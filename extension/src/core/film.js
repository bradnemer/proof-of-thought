// The time-lapse video's model: the text as it stood at any moment, with each
// character's category. Rebuilt from the event record, never from a screen
// recording.

import { CATEGORIES } from './classify.js';

// rep: replay(); cls: classify(); tl: timeline(); clockAt from signals.js.
export function prepare(rep, cls, tl, clockAt) {
  const ops = rep.ops;
  // Each edit takes the category its surviving characters ended up with.
  const tally = ops.map(() => ({}));
  rep.origin.forEach((n, k) => {
    if (/\s/.test(rep.text[k])) return;
    tally[n][cls.cats[k]] = (tally[n][cls.cats[k]] || 0) + 1;
  });
  const opCat = ops.map((op, n) => {
    const best = Object.entries(tally[n]).sort((a, b) => b[1] - a[1])[0];
    if (best) return best[0];
    if (op.kind === 'unobserved') return 'u';
    if (op.kind === 'paste' || op.kind === 'drop') return 'p';
    return 'h';
  });
  const at = tl.pts.map((p) => p.at);
  const chats = cls.chats.map((c) => ({ at: clockAt(tl, c.t), label: c.label, n: ops.filter((op) => op.t <= c.t).length }));
  return { ops, opCat, at, end: tl.end, chats, finalText: rep.text };
}

// How many edits have happened by a point of the replay (0..1). Uses active
// writing time; if the record has almost no time spread, uses edit order.
export function opsAt(film, progress) {
  const p = Math.min(1, Math.max(0, progress));
  if (p >= 1) return film.ops.length;
  if (film.end < 2000) return Math.floor(p * film.ops.length);
  const clock = p * film.end;
  let lo = 0;
  let hi = film.at.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (film.at[mid] <= clock) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Applies edits forward; going backwards starts again from empty.
export class Player {
  constructor(film) {
    this.film = film;
    this.reset();
  }

  reset() {
    this.count = 0;
    this.text = '';
    this.cats = [];
    this.caret = 0;
    this.lastKind = null;
  }

  seek(count) {
    if (count < this.count) this.reset();
    const { ops, opCat } = this.film;
    while (this.count < count) {
      const op = ops[this.count];
      const c = opCat[this.count];
      this.text = this.text.slice(0, op.pos) + op.ins + this.text.slice(op.pos + op.del);
      this.cats.splice(op.pos, op.del, ...new Array(op.insLen).fill(c));
      this.caret = op.pos + op.insLen;
      this.lastKind = op.kind;
      this.count++;
    }
    return this;
  }

  shares() {
    const counts = Object.fromEntries(CATEGORIES.map((c) => [c, 0]));
    let total = 0;
    for (let k = 0; k < this.text.length; k++) {
      if (/\s/.test(this.text[k])) continue;
      counts[this.cats[k]]++;
      total++;
    }
    return { counts, total };
  }
}

// Breaks text into lines of at most `width` characters, at spaces where
// possible. Returns [start, end) pairs.
export function wrap(text, width) {
  const lines = [];
  let start = 0;
  while (start <= text.length) {
    const nl = text.indexOf('\n', start);
    const hardEnd = nl === -1 ? text.length : nl;
    if (hardEnd - start <= width) {
      lines.push([start, hardEnd]);
      if (nl === -1) break;
      start = nl + 1;
      continue;
    }
    let cut = text.lastIndexOf(' ', start + width);
    if (cut <= start) cut = start + width;
    else cut += 1;
    lines.push([start, cut]);
    start = cut;
  }
  return lines;
}
