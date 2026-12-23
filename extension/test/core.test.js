import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diff, apply } from '../src/core/diff.js';
import { seal, verifyChain } from '../src/core/chain.js';
import { replay } from '../src/core/replay.js';
import { classify } from '../src/core/classify.js';
import { signals } from '../src/core/signals.js';
import { pasteMatch, ideaOverlap } from '../src/core/similarity.js';
import { keywordLabel } from '../src/core/labels.js';
import { summarizeWithHash, signProof, verifyProof, FORMAT } from '../src/core/proof.js';

const T0 = Date.UTC(2026, 11, 20, 9, 0, 0);
const sec = (s) => T0 + s * 1000;

// Types `text` one character at a time from `pos`, starting at time `t` (seconds).
function typeText(text, pos, t, gap = 0.15) {
  return [...text].map((ch, k) => ({ type: 'edit', t: sec(t + k * gap), pos: pos + k, del: 0, ins: ch, kind: 'typed' }));
}

test('diff finds the single edit between two strings', () => {
  assert.deepEqual(diff('hello world', 'hello brave world'), { pos: 6, del: 0, ins: 'brave ' });
  assert.deepEqual(diff('abc', 'axc'), { pos: 1, del: 1, ins: 'x' });
  assert.deepEqual(diff('abc', ''), { pos: 0, del: 3, ins: '' });
  for (const [a, b] of [['', 'x'], ['the cat', 'the hat'], ['aaa', 'aaaa'], ['line\nnext', 'line\n\nnext']]) {
    assert.equal(apply(a, diff(a, b)), b);
  }
});

test('diff uses the caret to place a repeated character', () => {
  // Typing a third "l" after "hel" in "helo": caret ends at 4.
  assert.deepEqual(diff('helo', 'hello', 4), { pos: 3, del: 0, ins: 'l' });
  assert.deepEqual(diff('helo', 'hello', 3), { pos: 2, del: 0, ins: 'l' });
});

test('hash chain detects any change', async () => {
  const { events } = await seal([{ type: 'start', t: 1 }, { type: 'edit', t: 2, pos: 0, del: 0, ins: 'a', kind: 'typed' }]);
  assert.equal((await verifyChain(events)).ok, true);
  const tampered = events.map((e) => ({ ...e }));
  tampered[1].ins = 'b';
  const r = await verifyChain(tampered);
  assert.equal(r.ok, false);
  assert.equal(r.badIndex, 1);
  assert.equal((await verifyChain([events[1]])).ok, false);
});

test('replay rebuilds the text and remembers where each character came from', () => {
  const evs = [
    { type: 'start', t: sec(0) },
    ...typeText('Hello', 0, 1),
    { type: 'edit', t: sec(5), pos: 5, del: 0, ins: ' world', kind: 'paste' },
    { type: 'edit', t: sec(6), pos: 0, del: 1, ins: '', kind: 'delete' },
    { type: 'edit', t: sec(7), pos: 0, del: 0, ins: 'J', kind: 'typed' },
  ];
  const r = replay(evs);
  assert.equal(r.text, 'Jello world');
  assert.equal(r.ops[r.origin[0]].kind, 'typed');
  assert.equal(r.ops[r.origin[6]].kind, 'paste');
  assert.equal(r.origin.length, r.text.length);
});

test('replay rejects an edit that does not fit', () => {
  const r = replay([{ type: 'edit', t: 1, pos: 4, del: 0, ins: 'x', kind: 'typed' }]);
  assert.equal(r.text, '');
  assert.equal(r.errors.length, 1);
});

test('similarity helpers', () => {
  const reply = 'Research on news deserts points to measurable consequences. Municipal borrowing costs tend to rise after a local paper closes.';
  assert.equal(pasteMatch('Municipal borrowing costs tend to rise', reply), 1);
  assert.ok(pasteMatch('Something else entirely that nobody said anywhere at all', reply) < 0.2);
  assert.ok(ideaOverlap('When a local paper closes, the town pays more to borrow money, research on news deserts shows.', reply) > 0.45);
  assert.ok(ideaOverlap('I grew up reading the police blotter aloud at breakfast with my father.', reply) < 0.2);
});

test('keyword labels', () => {
  assert.equal(keywordLabel('Can you fix the spelling in this?'), 'spelling');
  assert.equal(keywordLabel('Is it true the US lost half its newspapers since 2005?'), 'fact');
  assert.equal(keywordLabel('Give me honest feedback on this paragraph'), 'review');
  assert.equal(keywordLabel('Write a paragraph summarising the research'), 'drafting');
  assert.equal(keywordLabel('What are some examples of towns replacing their paper?'), 'ideas');
});

function scenario() {
  const reply = 'Research on news deserts points to measurable consequences. Municipal borrowing costs tend to rise after a local paper closes, and fewer candidates run for office.';
  const ideas = 'Some public libraries now host community reporters who cover council meetings, treating local news as a public good.';
  let text = '';
  const evs = [{ type: 'start', t: sec(0), url: 'https://example.test/doc', title: 'Essay' }];
  const push = (list) => {
    for (const e of list) {
      evs.push(e);
      text = apply(text, e);
    }
  };
  push(typeText('I grew up reading the police blotter at breakfast. ', 0, 1));
  // AI chat 1: drafting, reply copied and pasted.
  evs.push({ type: 'ai_prompt', t: sec(30), id: 'c1', site: 'chat.example', text: 'Write a summary of research on news deserts' });
  evs.push({ type: 'ai_reply', t: sec(40), id: 'c1', text: reply });
  evs.push({ type: 'ai_copy', t: sec(45), site: 'chat.example', text: reply.split('. ')[1] });
  push([{ type: 'edit', t: sec(50), pos: text.length, del: 0, ins: reply.split('. ')[1] + ' ', kind: 'paste' }]);
  // AI chat 2: ideas, then the writer types their own sentence on the same idea.
  evs.push({ type: 'ai_prompt', t: sec(60), id: 'c2', site: 'chat.example', text: 'What are some examples of communities replacing papers?' });
  evs.push({ type: 'ai_reply', t: sec(70), id: 'c2', text: ideas });
  push(typeText('Public libraries could host community reporters, treating local news as something everyone owns. ', text.length, 80, 0.12));
  // AI chat 3: spelling; the writer fixes a word in the middle.
  evs.push({ type: 'ai_prompt', t: sec(100), id: 'c3', site: 'chat.example', text: 'Check the spelling please' });
  evs.push({ type: 'ai_reply', t: sec(105), id: 'c3', text: 'Looks fine.' });
  const at = text.indexOf('blotter');
  push([{ type: 'edit', t: sec(110), pos: at, del: 7, ins: 'blotters', kind: 'replace' }]);
  // A quotation pasted from a non-AI page.
  push([{ type: 'edit', t: sec(120), pos: text.length, del: 0, ins: '"Someone is watching." ', kind: 'paste' }]);
  return { evs, text };
}

test('classify assigns the categories from the rules', () => {
  const { evs, text } = scenario();
  const r = replay(evs);
  assert.equal(r.text, text);
  const c = classify(r, evs);
  const catAt = (needle) => c.cats[r.text.indexOf(needle)];
  assert.equal(catAt('I grew up'), 'h');
  assert.equal(catAt('Municipal'), 'g');
  assert.equal(catAt('Public libraries'), 'i');
  assert.equal(catAt('blotters'), 's');
  assert.equal(catAt('Someone is watching'), 'p');
  const c1 = c.chats.find((x) => x.id === 'c1');
  assert.equal(c1.label, 'drafting');
  assert.equal(c1.labelSource, 'keywords');
  assert.ok(c1.kept.g > 50);
  const total = Object.values(c.counts).reduce((a, b) => a + b, 0);
  assert.equal(total, c.total);
});

test('a writer label overrides the keyword guess', () => {
  const { evs } = scenario();
  evs.push({ type: 'label', t: sec(200), id: 'c3', label: 'review' });
  const c = classify(replay(evs), evs);
  const c3 = c.chats.find((x) => x.id === 'c3');
  assert.equal(c3.label, 'review');
  assert.equal(c3.labelSource, 'writer');
});

test('unobserved text is counted separately', () => {
  const evs = [
    { type: 'start', t: sec(0) },
    { type: 'edit', t: sec(0), pos: 0, del: 0, ins: 'Already here. ', kind: 'unobserved' },
    ...typeText('Mine.', 14, 1),
  ];
  const c = classify(replay(evs), evs);
  assert.equal(c.counts.u, 'Already here.'.length - 1);
  assert.equal(c.counts.h, 5);
});

test('signals measure revision and pauses', () => {
  const evs = [
    { type: 'start', t: sec(0) },
    ...typeText('abcdef', 0, 1),
    { type: 'edit', t: sec(10), pos: 3, del: 3, ins: '', kind: 'delete' },
    ...typeText('xyz', 0, 20),
  ];
  const s = signals(replay(evs));
  assert.equal(s.typed, 9);
  assert.equal(s.deleted, 3);
  assert.equal(s.pauses, 2);
  assert.ok(s.outOfOrder >= 1);
});

test('a signed full proof verifies, and tampering is caught', async () => {
  const { evs, text } = scenario();
  const { events, head } = await seal(evs);
  const summary = await summarizeWithHash(events);
  assert.equal(Object.values(summary.shares).reduce((a, b) => a + b, 0), 100);
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = await crypto.subtle.exportKey('jwk', keys.publicKey);
  const proof = await signProof({ format: FORMAT, level: 'full', doc: { title: 'Essay' }, createdAt: '2026-12-20T09:00:00Z', summary, chain: { head, count: events.length }, events }, keys.privateKey, pub);
  const ok = await verifyProof(proof, text);
  assert.equal(ok.ok, true, JSON.stringify(ok.checks));
  assert.ok(ok.checks.some((c) => c.label === 'Text matches the proof'));

  const edited = structuredClone(proof);
  edited.summary.shares.h = 99;
  assert.equal((await verifyProof(edited)).ok, false);

  const rewritten = structuredClone(proof);
  rewritten.events[3].ins = 'X';
  assert.equal((await verifyProof(rewritten)).ok, false);

  const otherText = await verifyProof(proof, text + ' extra');
  assert.ok(otherText.checks.some((c) => c.label === 'Text differs from the proof'));
});

import { prepare, opsAt, Player, wrap } from '../src/core/film.js';
import { timeline, clockAt } from '../src/core/signals.js';

test('the replay video model rebuilds the text and its colours', () => {
  const { evs } = scenario();
  const r = replay(evs);
  const c = classify(r, evs);
  const film = prepare(r, c, timeline(r), clockAt);
  const p = new Player(film).seek(opsAt(film, 1));
  assert.equal(p.text, r.text);
  assert.equal(p.cats[r.text.indexOf('Municipal')], 'g');
  assert.equal(p.cats[r.text.indexOf('I grew up')], 'h');
  // Seeking backwards starts again and lands on the same state.
  const half = opsAt(film, 0.5);
  const a = new Player(film).seek(half).text;
  assert.equal(p.seek(half).text, a);
  assert.ok(half > 0 && half < r.ops.length);
  assert.equal(film.chats.length, 3);
});

test('wrapping breaks at spaces and keeps every character', () => {
  const text = 'one two three four five six\nseven';
  const lines = wrap(text, 10);
  // A line may end in one space past the width; it is invisible.
  assert.ok(lines.every(([a, b]) => text.slice(a, b).replace(/ $/, '').length <= 10));
  assert.equal(lines.map(([a, b]) => text.slice(a, b)).join('').replace(/\n/g, ''), text.replace(/\n/g, ''));
});
