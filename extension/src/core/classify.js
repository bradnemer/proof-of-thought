// Turns the replayed history into the six categories, plus two honest extras:
//   h human written, s AI spell-checked, f AI fact-checked, r AI reviewed,
//   i AI-inspired, g AI-generated, p pasted from a non-AI source,
//   u unobserved (appeared while nothing was recording).
// The on-device model only says what each chat was for; these rules do the rest.

import { keywordLabel } from './labels.js';
import { pasteMatch, ideaOverlap } from './similarity.js';

export const CATEGORIES = ['h', 's', 'f', 'r', 'i', 'g', 'p', 'u'];

const MIN = 60 * 1000;
export const RULES = {
  pasteMatch: 0.6, // share of a paste found in AI text to call it AI-generated
  inspired: 0.45, // idea overlap for AI-inspired
  retyped: 0.85, // overlap so high that typed text is a copy of the AI reply
  window: { spelling: 5 * MIN, fact: 10 * MIN, review: 20 * MIN, inspired: 60 * MIN },
};

// A purpose picked by the writer wins, then the on-device model's, then a
// keyword guess.
export function collectChats(events) {
  const chats = new Map();
  let removed = 0;
  const copies = [];
  for (const ev of events) {
    if (ev.type === 'ai_prompt') {
      chats.set(ev.id, { id: ev.id, t: ev.t, site: ev.site, prompt: ev.text, reply: '', replyT: null, label: null, labelSource: null });
    } else if (ev.type === 'ai_reply' && chats.has(ev.id)) {
      const c = chats.get(ev.id);
      c.reply = ev.text;
      c.replyT = ev.t;
    } else if (ev.type === 'ai_copy') {
      if (![...chats.values()].some((c) => c.site === ev.site)) {
        // Copied from a chat whose prompt was not recorded. List it, so the
        // writer can see it is in the record and remove it.
        const id = 'copy' + ev.t;
        chats.set(id, { id, t: ev.t, site: ev.site, prompt: '', reply: ev.text, replyT: ev.t, label: 'drafting', labelSource: 'copy' });
      }
      copies.push({ t: ev.t, site: ev.site, text: ev.text });
    } else if (ev.type === 'label' && chats.has(ev.id)) {
      const c = chats.get(ev.id);
      const source = ev.by === 'model' ? 'model' : 'writer';
      if (source === 'model' && c.labelSource === 'writer') continue;
      c.label = ev.label;
      c.labelSource = source;
    } else if (ev.type === 'chat_removed') removed++;
  }
  for (const c of chats.values()) {
    if (c.label) continue;
    c.label = keywordLabel(c.prompt);
    c.labelSource = 'keywords';
  }
  const list = [...chats.values()].sort((a, b) => a.t - b.t);
  for (const cp of copies) {
    const before = list.filter((c) => c.site === cp.site && c.t <= cp.t);
    cp.chatId = before.length ? before[before.length - 1].id : null;
  }
  return { chats: list, copies, removed };
}

export function classify(rep, events) {
  const { chats, copies, removed } = collectChats(events);
  const byId = new Map(chats.map((c) => [c.id, c]));
  const sources = [
    ...chats.filter((c) => c.reply).map((c) => ({ chatId: c.id, t: c.replyT, text: c.reply })),
    ...copies.map((c) => ({ chatId: c.chatId, t: c.t, text: c.text })),
  ];

  const opCat = [];
  const opChat = [];
  const opNote = [];
  for (const op of rep.ops) {
    let cat = 'h';
    let chat = null;
    let note = null;
    if (op.kind === 'unobserved') cat = 'u';
    else if (op.kind === 'paste' || op.kind === 'drop') {
      let best = { score: 0 };
      for (const s of sources) {
        if (s.t > op.t) continue;
        const score = pasteMatch(op.ins, s.text);
        if (score > best.score) best = { score, chatId: s.chatId };
      }
      if (best.score >= RULES.pasteMatch) {
        cat = 'g';
        chat = best.chatId;
        note = 'pasted';
      } else cat = 'p';
    } else if (op.insLen > 0) {
      const inside = op.del > 0 || op.pos < op.lenBefore;
      const recent = (label) => {
        const c = [...chats].reverse().find((x) => x.label === label && x.t <= op.t);
        return c && op.t - (c.replyT || c.t) <= RULES.window[label] ? c : null;
      };
      let c;
      if (inside && op.insLen <= 20 && (c = recent('spelling'))) { cat = 's'; chat = c.id; }
      else if (inside && op.insLen <= 200 && (c = recent('fact'))) { cat = 'f'; chat = c.id; }
      else if (inside && (c = recent('review'))) { cat = 'r'; chat = c.id; }
    }
    opCat.push(cat);
    opChat.push(chat);
    opNote.push(note);
  }

  const text = rep.text;
  const cats = rep.origin.map((n) => opCat[n]);
  const charChat = rep.origin.map((n) => opChat[n]);
  const charNote = rep.origin.map((n) => opNote[n]);

  // AI-inspired and retyped: sentence by sentence, for text still counted as human.
  const links = [];
  const re = /[^.!?\n]+[.!?]*["'\u201d\u2019)]*\s*/g;
  let m;
  while ((m = re.exec(text))) {
    const a = m.index;
    const b = a + m[0].length;
    let human = 0;
    let solid = 0;
    let first = Infinity;
    let last = 0;
    for (let k = a; k < b; k++) {
      if (/\s/.test(text[k])) continue;
      solid++;
      if (cats[k] === 'h') human++;
      const t = rep.ops[rep.origin[k]].t;
      first = Math.min(first, t);
      last = Math.max(last, t);
    }
    if (solid === 0 || human / solid < 0.6) continue;
    const sentence = m[0];
    let best = { score: 0 };
    for (const c of chats) {
      if (!c.reply || c.replyT > last || first - c.replyT > RULES.window.inspired) continue;
      const score = ideaOverlap(sentence, c.reply);
      if (score > best.score) best = { score, chat: c };
    }
    if (best.score >= RULES.inspired) {
      const cat = best.score >= RULES.retyped ? 'g' : 'i';
      for (let k = a; k < b; k++) {
        if (cats[k] !== 'h') continue;
        cats[k] = cat;
        charChat[k] = best.chat.id;
        charNote[k] = cat === 'g' ? 'retyped' : null;
      }
      links.push({ start: a, end: b, chatId: best.chat.id, score: Math.round(best.score * 100) / 100, cat });
    }
  }

  const counts = Object.fromEntries(CATEGORIES.map((c) => [c, 0]));
  let total = 0;
  for (let k = 0; k < text.length; k++) {
    if (/\s/.test(text[k])) continue;
    counts[cats[k]]++;
    total++;
  }
  for (const c of chats) {
    c.kept = Object.fromEntries(CATEGORIES.map((x) => [x, 0]));
    c.retyped = 0;
  }
  for (let k = 0; k < text.length; k++) {
    const c = charChat[k] && byId.get(charChat[k]);
    if (!c || /\s/.test(text[k])) continue;
    c.kept[cats[k]]++;
    if (charNote[k] === 'retyped') c.retyped++;
  }
  for (const c of chats) {
    c.pasted = rep.ops.filter((op, n) => opChat[n] === c.id && opNote[n] === 'pasted').reduce((s, op) => s + op.insLen, 0);
  }
  return { cats, charChat, counts, total, chats, removed, links };
}
