// Text similarity used for two jobs:
//  - matching a paste to text copied from or shown by an AI tool
//  - spotting "AI-inspired" sentences (same idea, different words)
//
// PROTOTYPE: idea overlap uses word and word-pair overlap. The plan replaces
// it with a pinned EmbeddingGemma model, which also catches paraphrase.

const STOP = new Set(('a an and are as at be been but by can could did do does for from had has have how i if in into is it its ' +
  'just may me more most my no not of on or our so some such than that the their them then there these they this those ' +
  'to too us was we were what when which while who why will with would you your about also very much many one other ' +
  'over only own same should after before because between both each few further here once out up down off again').split(' '));

export function normalize(text) {
  return text.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim();
}

export function words(text) {
  return normalize(text).match(/[a-z0-9']+/g) || [];
}

export function contentWords(text) {
  return words(text).filter((w) => w.length > 2 && !STOP.has(w)).map(stem);
}

function stem(w) {
  return w.replace(/(ing|ed|es|s|ly)$/, '') || w;
}

function shingles(list, n) {
  const out = new Set();
  for (let k = 0; k + n <= list.length; k++) out.add(list.slice(k, k + n).join(' '));
  return out;
}

function containment(a, b) {
  if (a.size === 0) return 0;
  let hit = 0;
  for (const x of a) if (b.has(x)) hit++;
  return hit / a.size;
}

// Share of the pasted text that also appears in the source, from 0 to 1.
export function pasteMatch(pasted, source) {
  const p = normalize(pasted);
  const s = normalize(source);
  if (p.length === 0) return 0;
  if (s.includes(p)) return 1;
  const pw = words(p);
  if (pw.length < 5) return 0;
  return containment(shingles(pw, 5), shingles(words(s), 5));
}

// How much of a sentence's substance appears in the AI text, from 0 to 1.
export function ideaOverlap(sentence, source) {
  const a = contentWords(sentence);
  if (a.length < 4) return 0;
  const b = contentWords(source);
  const uni = containment(new Set(a), new Set(b));
  const bi = containment(shingles(a, 2), shingles(b, 2));
  return 0.6 * uni + 0.4 * bi;
}
