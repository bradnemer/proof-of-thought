import { getMeta, getEvents, getSettings } from '../store.js';
import { replay } from '../core/replay.js';
import { classify, CATEGORIES } from '../core/classify.js';
import { signals, timeline, clockAt } from '../core/signals.js';
import { summarize } from '../core/summary.js';
import { LABELS, NANO_SYSTEM_PROMPT, NANO_SCHEMA } from '../core/labels.js';

const CAT = {
  h: ['Human written', 'Typed by the writer with no AI chat behind it.'],
  s: ['AI spell-checked', 'Small fixes made soon after a spelling or grammar chat.'],
  f: ['AI fact-checked', 'Edits made soon after a fact-check chat.'],
  r: ['AI reviewed', 'Revisions made soon after asking an AI for feedback.'],
  i: ['AI-inspired', 'The writer\u2019s own words on an idea from an AI reply.'],
  g: ['AI-generated', 'Pasted from an AI reply, or retyped nearly word for word.'],
  p: ['Pasted from elsewhere', 'Pasted text that matches no recorded AI chat: quotes, notes, other sources.'],
  u: ['Unobserved', 'Appeared while nothing was recording, so its origin is unknown.'],
};

const $ = (id) => document.getElementById(id);
const id = new URLSearchParams(location.search).get('id');
const color = (c) => `var(--${c})`;
const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'style') n.style.cssText = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k in n) n[k] = v;
    else n.setAttribute(k, v);
  }
  n.append(...kids.filter((x) => x !== null && x !== undefined));
  return n;
};
const svg = (tag, attrs = {}) => {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};
const mins = (ms) => {
  const m = Math.round(ms / 60000);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};
const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;

let filter = null;
let state = null;

async function load() {
  const meta = await getMeta(id);
  if (!meta) {
    $('title').textContent = 'No record found';
    $('meta').textContent = 'It may have been deleted.';
    return;
  }
  const events = await getEvents(id);
  const rep = replay(events);
  state = {
    meta,
    events,
    rep,
    cls: classify(rep, events),
    sum: summarize(events),
    sig: signals(rep),
    tl: timeline(rep),
  };
  render();
  askModel();
}

function render() {
  const { meta, rep, cls, sum, sig } = state;
  document.title = `Proof of Thought: ${meta.title}`;
  $('title').textContent = meta.title || meta.host || 'Untitled';
  $('meta').textContent = `${sum.words} words · ${sum.sessions} session${sum.sessions === 1 ? '' : 's'} · ${mins(sig.activeMs)} active · ${sum.aiInteractions} AI chat${sum.aiInteractions === 1 ? '' : 's'} · ${sum.observed}% observed`;
  $('recording').hidden = !meta.recording;

  const shown = CATEGORIES.filter((c) => sum.counts[c] > 0);
  $('bar').replaceChildren(...shown.map((c) => el('span', { style: `width:${(sum.counts[c] / Math.max(1, sum.characters)) * 100}%;background:${color(c)}`, title: `${CAT[c][0]} ${sum.shares[c]}%` })));
  $('bar').setAttribute('aria-label', shown.map((c) => `${CAT[c][0]} ${sum.shares[c]}%`).join(', ') || 'No text yet');
  $('cats').replaceChildren(...CATEGORIES.filter((c) => c !== 'p' && c !== 'u' ? true : sum.counts[c] > 0).map((c) =>
    el('li', { className: sum.counts[c] ? '' : 'zero' }, el('i', { style: `background:${color(c)}` }), el('b', {}, CAT[c][0]), el('em', {}, `${sum.shares[c]}%`), el('small', {}, CAT[c][1]))));
  $('story').textContent = story(sum, sig);

  renderChips(shown);
  renderDoc(rep, cls);
  renderTimeline(cls);
  renderLedger(cls);
  renderSignals(sig);
  renderIntegrity();
}

function story(sum, sig) {
  if (!sum.characters) return 'Nothing written yet. Start typing in the recorded text box.';
  const parts = [];
  const human = sum.shares.h + sum.shares.s + sum.shares.f + sum.shares.r + sum.shares.i;
  parts.push(`${human}% of the text was typed by the writer${sum.shares.i || sum.shares.s || sum.shares.f || sum.shares.r ? ', some of it with AI help' : ''}.`);
  if (sum.shares.g) parts.push(`${sum.shares.g}% came from AI replies.`);
  if (sum.shares.p) parts.push(`${sum.shares.p}% was pasted from other sources.`);
  if (sum.shares.u) parts.push(`${sum.shares.u}% appeared while nothing was recording.`);
  parts.push(`The writer deleted ${sig.deleted} characters along the way and paused to think ${sig.pauses} time${sig.pauses === 1 ? '' : 's'}.`);
  return parts.join(' ');
}

function renderChips(shown) {
  $('chips').replaceChildren(...shown.map((c) => el('button', {
    'aria-pressed': String(filter === c),
    onclick: () => {
      filter = filter === c ? null : c;
      render();
    },
  }, el('i', { style: `background:${color(c)}` }), CAT[c][0])));
}

function renderDoc(rep, cls) {
  const doc = $('doc');
  doc.classList.toggle('filter', !!filter);
  if (!rep.text) {
    doc.replaceChildren(el('p', { className: 'empty' }, 'No text recorded yet.'));
    return;
  }
  const chats = new Map(cls.chats.map((c) => [c.id, c]));
  const runs = [];
  let a = 0;
  for (let k = 1; k <= rep.text.length; k++) {
    if (k < rep.text.length && cls.cats[k] === cls.cats[a] && cls.charChat[k] === cls.charChat[a]) continue;
    const c = cls.cats[a];
    const chat = chats.get(cls.charChat[a]);
    const title = CAT[c][0] + (chat ? ` \u2014 from chat: \u201c${chat.prompt.slice(0, 80)}\u201d` : '');
    runs.push(el('span', { 'data-c': c, className: filter === c ? 'on' : '', style: `--c:${color(c)}`, title }, rep.text.slice(a, k)));
    a = k;
  }
  doc.replaceChildren(...runs);
}

function renderTimeline(cls) {
  const { tl } = state;
  const chart = $('chart');
  chart.replaceChildren();
  const W = chart.clientWidth || 800;
  const H = 280;
  chart.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const pad = { l: 44, r: 12, t: 12, b: 28 };
  const end = Math.max(tl.end, 60000);
  const maxW = Math.max(10, ...tl.pts.map((p) => p.words));
  const x = (at) => pad.l + (at / end) * (W - pad.l - pad.r);
  const y = (w) => H - pad.b - (w / maxW) * (H - pad.t - pad.b);
  const ink = getComputedStyle(document.body).getPropertyValue('--soft');
  for (const f of [0, 0.5, 1]) {
    chart.append(svg('line', { x1: pad.l, x2: W - pad.r, y1: y(maxW * f), y2: y(maxW * f), stroke: 'currentColor', 'stroke-opacity': 0.12 }));
    const t = svg('text', { x: pad.l - 8, y: y(maxW * f) + 4, 'text-anchor': 'end', 'font-size': 12, fill: ink });
    t.textContent = Math.round(maxW * f);
    chart.append(t);
  }
  for (const f of [0, 0.5, 1]) {
    const t = svg('text', { x: x(end * f), y: H - 8, 'text-anchor': f === 0 ? 'start' : f === 1 ? 'end' : 'middle', 'font-size': 12, fill: ink });
    t.textContent = clock(end * f);
    chart.append(t);
  }
  for (const s of tl.sessionStarts.slice(1)) {
    chart.append(svg('line', { x1: x(s.at), x2: x(s.at), y1: pad.t, y2: H - pad.b, stroke: 'currentColor', 'stroke-opacity': 0.3, 'stroke-dasharray': '4 4' }));
  }
  if (tl.pts.length) {
    const d = tl.pts.map((p, k) => `${k ? 'L' : 'M'}${x(p.at).toFixed(1)},${y(p.words).toFixed(1)}`).join('');
    chart.append(svg('path', { d, fill: 'none', stroke: 'var(--h)', 'stroke-width': 2.5, 'stroke-linejoin': 'round' }));
  }
  for (const c of cls.chats) {
    const at = clockAt(tl, c.t);
    const dot = svg('circle', { cx: x(at), cy: pad.t + 6, r: 6, fill: color(catOfLabel(c.label)) });
    const t = svg('title');
    t.textContent = `${LABELS[c.label]} chat at ${clock(at)}: ${c.prompt.slice(0, 80) || 'copied text'}`;
    dot.append(t);
    chart.append(dot);
  }
  $('sessions').replaceChildren(...state.rep.sessions.map((s, k) => el('span', {}, `Session ${k + 1}: ${new Date(s.t).toLocaleString()}`)));
}

const catOfLabel = (label) => ({ spelling: 's', fact: 'f', review: 'r', ideas: 'i', drafting: 'g' })[label] || 'i';

function renderLedger(cls) {
  const body = $('ledger').tBodies[0];
  if (!cls.chats.length) {
    body.replaceChildren(el('tr', {}, el('td', { colSpan: 5, className: 'small' }, 'No AI chats recorded. Turn on the AI chat sites you use in the extension menu. When you open one while recording, you are asked whether to add the chats in that tab.')));
    return;
  }
  body.replaceChildren(...cls.chats.map((c) => {
    const select = el('select', { 'aria-label': 'What this chat was for', onchange: (e) => setLabel(c.id, e.target.value) },
      ...Object.entries(LABELS).map(([k, v]) => el('option', { value: k, selected: k === c.label }, v)));
    const src = el('span', { className: 'src' }, { writer: 'Set by you', model: 'Set by Chrome\u2019s built-in model', keywords: 'Guessed from keywords', copy: 'Assumed for copied text' }[c.labelSource]);
    const kept = CATEGORIES.filter((k) => c.kept[k] > 0).map((k) => el('div', { className: 'k' }, el('i', { style: `background:${color(k)}` }), `${c.kept[k]} chars ${CAT[k][0]}`));
    return el('tr', {},
      el('td', {}, new Date(c.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), el('span', { className: 'src' }, c.site)),
      el('td', { className: 'prompt' }, c.prompt || 'Text copied from this site, with no prompt recorded', c.reply ? el('details', {}, el('summary', {}, 'AI reply'), el('div', { className: 'reply' }, c.reply)) : el('span', { className: 'src' }, 'No reply captured')),
      el('td', {}, select, src),
      el('td', {}, el('div', { className: 'kept' }, ...(kept.length ? kept : [el('span', { className: 'small' }, 'Nothing traced to this chat')]))),
      el('td', {}, el('button', { className: 'btn', onclick: () => removeChat(c) }, 'Remove')));
  }));
}

async function setLabel(chatId, label) {
  await chrome.runtime.sendMessage({ type: 'label', proofId: id, chatId, label });
  load();
}

async function removeChat(c) {
  const traced = CATEGORIES.some((k) => c.kept[k] > 0);
  const warn = traced ? '\n\nSome of your text is traced to it. That text will no longer be linked to an AI chat.' : '';
  if (!confirm(`Remove this AI chat from the record for good?${warn}\n\nThe report and video will say that a chat was removed, but not what it said.`)) return;
  await chrome.runtime.sendMessage({ type: 'removeChat', proofId: id, chatId: c.id });
  load();
}

// Gemini Nano, Chrome's built-in model, works out what each chat was for. It
// runs on this computer and sees only the prompt. Answers are saved in the
// record, so the report and the video agree.
let asking = false;
async function askModel() {
  if (asking) return;
  const note = $('nanoState');
  if (!(await getSettings()).nano) {
    note.textContent = 'Chrome\u2019s built-in model is turned off in the extension menu, so purposes are guessed from keywords.';
    return;
  }
  if (typeof LanguageModel === 'undefined') {
    note.textContent = 'This browser has no built-in model, so purposes are guessed from keywords.';
    return;
  }
  asking = true;
  try {
    // Never starts a download: the model is used only if Chrome already has it.
    const avail = await LanguageModel.availability();
    if (avail !== 'available') {
      note.textContent = avail === 'downloading' ? 'Chrome is still downloading its built-in model. Until then, purposes are guessed from keywords.' : 'Chrome\u2019s built-in model is not ready on this computer, so purposes are guessed from keywords.';
      return;
    }
    const pending = state.cls.chats.filter((c) => c.labelSource === 'keywords');
    if (pending.length) {
      note.textContent = 'Asking Chrome\u2019s built-in model on this computer\u2026';
      const base = await LanguageModel.create({ initialPrompts: [{ role: 'system', content: NANO_SYSTEM_PROMPT }] });
      for (const c of pending) {
        const s = await base.clone();
        const out = await s.prompt(c.prompt.slice(0, 2000), { responseConstraint: NANO_SCHEMA });
        s.destroy();
        await chrome.runtime.sendMessage({ type: 'label', proofId: id, chatId: c.id, label: JSON.parse(out).label, by: 'model' });
      }
      base.destroy();
      load();
    }
    note.textContent = 'Purposes come from Chrome\u2019s built-in model, on this computer.';
  } catch (e) {
    note.textContent = 'Chrome\u2019s built-in model could not answer (' + e.message + '), so some purposes are guessed from keywords.';
  } finally {
    asking = false;
  }
}

function renderSignals(sig) {
  const items = [
    ['Revision', `${Math.round(sig.revisionRatio * 100)}%`, `${sig.deleted} characters deleted for every ${sig.typed} typed. Drafting by hand usually involves deleting and rewriting.`],
    ['Thinking pauses', String(sig.pauses), `Breaks of 2 seconds to 5 minutes. Longest: ${Math.round(sig.longestPause / 1000)} s.`],
    ['Typing bursts', `${sig.medianBurst} chars`, 'Typical run of typing between pauses.'],
    ['Jumps back', String(sig.outOfOrder), 'Times the writer moved elsewhere in the text to change it, rather than only adding to the end.'],
    ['Pastes', String(sig.pastes), 'Each paste is matched against the AI replies recorded before it.'],
    ['Active time', mins(sig.activeMs), `Across ${sig.sessions} session${sig.sessions === 1 ? '' : 's'}, with breaks over 5 minutes left out.`],
  ];
  $('signals').replaceChildren(...items.map(([h, v, p]) => el('div', { className: 'sg' }, el('h3', {}, h), el('div', { className: 'v' }, v), el('p', {}, p))));
}

const ICON_OK = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#2bb07f"/><path d="M7 12.5l3.2 3.2L17 9" stroke="#fff" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICON_NO = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#e9a92a"/><path d="M12 6.5v7M12 17v.5" stroke="#0b1f4b" stroke-width="2.6" stroke-linecap="round"/></svg>';

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function renderIntegrity() {
  const { rep, sum } = state;
  const checks = [];
  let match = 0;
  for (const c of rep.checks) if ((await sha256Hex(c.textAt)) === c.h) match++;
  checks.push([match === rep.checks.length, `${match} of ${rep.checks.length} snapshots match`, 'Every 30 seconds the page\u2019s actual text is fingerprinted. Replaying the edits must give the same text.']);
  checks.push([!rep.errors.length, rep.errors.length ? `${rep.errors.length} edits did not fit` : 'Every edit replays cleanly', rep.errors.length ? 'Some edits did not match the text at that point.' : 'The final text is rebuilt from the first keystroke.']);
  checks.push([sum.observed >= 95, `${sum.observed}% observed while written`, sum.observed >= 95 ? 'Nearly all text has a keystroke trail.' : 'Some text appeared while nothing was recording.']);
  if (sum.removedChats) checks.push([false, `${sum.removedChats} AI chat${sum.removedChats === 1 ? '' : 's'} removed by the writer`, 'Text that came from a removed chat is no longer linked to AI.']);
  $('checks').replaceChildren(...checks.map(([ok, b, s]) => {
    const li = el('li', {});
    li.innerHTML = ok ? ICON_OK : ICON_NO; // fixed markup only
    li.append(el('div', {}, el('b', {}, b), el('span', {}, s)));
    return li;
  }));
}

$('video').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL(`src/pages/video.html?id=${id}`) }));
$('delete').addEventListener('click', async () => {
  if (!confirm('Delete this record from this device? This cannot be undone.')) return;
  await chrome.runtime.sendMessage({ type: 'remove', proofId: id });
  window.close();
});

// While recording, follow along.
let pendingReload = null;
chrome.storage.onChanged.addListener((changes) => {
  if (!changes.proofs) return;
  const after = changes.proofs.newValue?.[id];
  const before = changes.proofs.oldValue?.[id];
  if (!after || after.count === before?.count) return;
  clearTimeout(pendingReload);
  pendingReload = setTimeout(load, 1000);
});
addEventListener('resize', () => state && renderTimeline(state.cls));

load();
