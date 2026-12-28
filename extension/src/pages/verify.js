import { verifyProof } from '../core/proof.js';
import { CATEGORIES } from '../core/classify.js';
import { TRUSTED_ROOTS } from '../core/roots.js';

const NAMES = { h: 'Human written', s: 'AI spell-checked', f: 'AI fact-checked', r: 'AI reviewed', i: 'AI-inspired', g: 'AI-generated', p: 'Pasted from elsewhere', u: 'Unobserved' };
const $ = (id) => document.getElementById(id);
const make = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

$('go').addEventListener('click', async () => {
  const out = $('out');
  out.replaceChildren();
  const file = $('file').files[0];
  if (!file) {
    out.append(make('p', 'verdict bad', 'Choose a proof file first.'));
    return;
  }
  let proof;
  try {
    proof = JSON.parse(await file.text());
  } catch {
    out.append(make('p', 'verdict bad', 'That file is not a proof: it is not valid JSON.'));
    return;
  }
  const text = $('text').value;
  const r = await verifyProof(proof, text.length ? text : undefined, { roots: TRUSTED_ROOTS, online: true });
  out.append(make('p', 'verdict' + (r.ok ? '' : ' bad'), r.ok ? 'The proof checks out.' : 'This proof does not check out.'));
  const s = proof.summary;
  if (s?.shares) {
    out.append(make('p', '', `\u201c${proof.doc?.title || 'Untitled'}\u201d \u00b7 ${s.words} words \u00b7 ${s.sessions} sessions \u00b7 ${s.aiInteractions} AI chats`));
    const bar = make('div', 'bar');
    const shares = make('div', 'shares');
    for (const c of CATEGORIES) {
      if (!s.shares[c]) continue;
      const seg = make('span');
      seg.style.cssText = `width:${s.shares[c]}%;background:var(--${c})`;
      bar.append(seg);
      const item = make('span', '', `${NAMES[c]} ${s.shares[c]}%`);
      const sw = make('i');
      sw.style.background = `var(--${c})`;
      item.prepend(sw);
      shares.append(item);
    }
    out.append(bar, shares);
  }
  const list = make('ul');
  for (const c of r.checks) {
    const li = make('li', c.ok ? 'ok' : 'no');
    li.append(make('b', '', c.label), make('span', '', c.detail));
    list.append(li);
  }
  out.append(list);
});
