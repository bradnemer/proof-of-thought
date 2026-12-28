// The summary card a reader sees. It works as a plain static page: the proof
// comes from the link's '#' part or a file, and is checked in this browser.

import { decodeCard } from '../core/link.js';
import { verifyProof } from '../core/proof.js';
import { CATEGORIES } from '../core/classify.js';
import { sha256Hex } from '../core/chain.js';
import { TRUSTED_ROOTS } from '../core/roots.js';

const NAMES = { h: 'Human written', s: 'AI spell-checked', f: 'AI fact-checked', r: 'AI reviewed', i: 'AI-inspired', g: 'AI-generated', p: 'Pasted from elsewhere', u: 'Unobserved' };
const main = document.getElementById('main');

function make(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'style') n.style.cssText = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n[k] = v;
  }
  n.append(...kids.filter((x) => x !== null && x !== undefined));
  return n;
}

const day = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

async function show(proof) {
  const r = await verifyProof(proof, undefined, { roots: TRUSTED_ROOTS, online: true });
  const s = proof.summary || {};
  const warn = r.checks.some((c) => !c.ok);
  const verdict = !r.ok
    ? make('p', { className: 'verdict bad' }, make('i'), 'This proof does not check out')
    : make('p', { className: 'verdict' + (warn ? ' warn' : '') }, make('i'), r.stamped ? `Signed and timestamped ${day(r.stamped)}` + (r.anchored ? ', anchored in Bitcoin' : '') : r.anchored ? `Signed and anchored in Bitcoin ${day(r.anchored)}` : 'Signed, not timestamped');
  const shown = CATEGORIES.filter((c) => s.shares?.[c] > 0);
  const card = make('article', { className: 'card' },
    make('header', { className: 'top' },
      make('p', { className: 'kicker' }, 'Proof of Thought'),
      make('h1', {}, proof.doc?.title || 'Untitled'),
      verdict),
    make('div', { className: 'body' },
      make('div', { className: 'bar', role: 'img', ariaLabel: shown.map((c) => `${NAMES[c]} ${s.shares[c]}%`).join(', ') },
        ...shown.map((c) => make('span', { style: `width:${s.shares[c]}%;background:var(--${c})` }))),
      make('ul', { className: 'cats' }, ...shown.map((c) => make('li', {}, make('i', { style: `background:var(--${c})` }), make('span', {}, NAMES[c]), make('em', {}, `${s.shares[c]}%`)))),
      make('div', { className: 'facts' },
        ...[[s.words, 'words'], [s.sessions, s.sessions === 1 ? 'writing session' : 'writing sessions'], [s.activeMinutes, 'minutes writing'], [s.aiInteractions, s.aiInteractions === 1 ? 'AI chat' : 'AI chats'], [`${s.observed}%`, 'observed while written']]
          .map(([v, l]) => make('div', {}, make('b', {}, String(v ?? '?')), make('span', {}, l)))),
      make('h2', {}, 'Checks'),
      make('ul', { className: 'checks' }, ...r.checks.map((c) => make('li', { className: c.ok ? 'ok' : 'no' }, make('b', {}, c.label), make('span', {}, c.detail)))),
      make('h2', {}, 'Is this the text you were given?'),
      textCheck(s.textHash),
      make('p', { className: 'note' }, 'This card was checked in your browser. ' + (r.lookedUp ? `Only the Bitcoin block number was looked up, at ${r.lookedUp}. ` : 'Nothing about it was sent anywhere. ') + 'Percentages describe how the text was made, recorded on the writer\u2019s device; they are evidence, not a verdict.')));
  main.replaceChildren(card);
  document.title = `Proof of Thought: ${proof.doc?.title || 'Untitled'}`;
}

function textCheck(textHash) {
  const result = make('p', { className: 'match' });
  const box = make('textarea', { ariaLabel: 'Paste the text', placeholder: 'Paste the text to check it is exactly the version this card covers.' });
  box.addEventListener('input', async () => {
    if (!box.value) return (result.textContent = '');
    const same = (await sha256Hex(box.value)) === textHash;
    result.textContent = same ? '\u2713 Exactly the text this card covers.' : '\u26A0 Not the same text. Even a small change gives a different result.';
  });
  return make('div', {}, box, result);
}

function empty(message) {
  const input = make('input', { type: 'file', accept: '.json,application/json' });
  input.addEventListener('change', async () => {
    try {
      await show(JSON.parse(await input.files[0].text()));
    } catch (e) {
      empty('That file is not a proof: ' + e.message);
    }
  });
  main.replaceChildren(make('div', { className: 'empty' }, make('h1', {}, 'Proof of Thought'), make('p', {}, message), make('label', {}, 'Open a proof file: ', input)));
}

async function start() {
  if (!/[#&][pq]=/.test(location.hash)) return empty('Open a summary card link to see its proof here.');
  try {
    await show(await decodeCard(location.hash));
  } catch (e) {
    empty('This link is damaged or incomplete: ' + e.message);
  }
}

addEventListener('hashchange', start);
start();
