// Builds, signs and checks a shareable proof file.

import { canonical, verifyChain, sha256Hex } from './chain.js';
import { replay } from './replay.js';
import { classify, CATEGORIES } from './classify.js';
import { signals } from './signals.js';

export const FORMAT = 'proof-of-thought/0.1';

// Everything the report shows comes from here, so a checker that recomputes
// it from the events must get exactly the same object.
export function summarize(events) {
  const rep = replay(events);
  const cls = classify(rep, events);
  const sig = signals(rep);
  const shares = {};
  let sum = 0;
  for (const c of CATEGORIES) {
    shares[c] = cls.total ? Math.round((cls.counts[c] / cls.total) * 100) : 0;
    sum += shares[c];
  }
  if (cls.total && sum !== 100) {
    // Put rounding drift on the largest category so shares add up to 100.
    const top = CATEGORIES.reduce((a, b) => (cls.counts[a] >= cls.counts[b] ? a : b));
    shares[top] += 100 - sum;
  }
  const observed = cls.total ? Math.round(((cls.total - cls.counts.u) / cls.total) * 100) : 100;
  return {
    words: (rep.text.match(/\S+/g) || []).length,
    characters: cls.total,
    counts: cls.counts,
    shares,
    observed,
    sessions: rep.sessions.length,
    activeMinutes: Math.round(sig.activeMs / 60000),
    aiInteractions: cls.chats.length,
    signals: {
      revisionRatio: Math.round(sig.revisionRatio * 100) / 100,
      pauses: sig.pauses,
      medianBurst: sig.medianBurst,
      outOfOrder: sig.outOfOrder,
      pastes: sig.pastes,
    },
    textHash: null,
  };
}

export async function summarizeWithHash(events) {
  const s = summarize(events);
  s.textHash = await sha256Hex(replay(events).text);
  return s;
}

function toB64(buf) {
  let s = '';
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s);
}

function fromB64(s) {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

// `timestamps` stays in the signed part, empty in new proofs, so that proofs
// signed by version 0.1 still check out.
export function signedPart(proof) {
  return canonical({ format: proof.format, level: proof.level, doc: proof.doc, summary: proof.summary, chain: proof.chain, timestamps: proof.timestamps || [], createdAt: proof.createdAt });
}

export async function signProof(proof, privateKey, publicKeyJwk) {
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(signedPart(proof)));
  // Only the parts of the key a checker needs, to keep cards short.
  const { kty, crv, x, y } = publicKeyJwk;
  return { ...proof, signature: { alg: 'ECDSA-P256-SHA256', publicKey: { kty, crv, x, y }, value: toB64(sig) } };
}

// Returns a list of checks, each { ok, label, detail }, plus an overall verdict.
// Works entirely in this browser: nothing is looked up or sent.
export async function verifyProof(proof, liveText) {
  const checks = [];
  const add = (ok, label, detail) => checks.push({ ok, label, detail });
  if (!proof || typeof proof !== 'object') proof = {};
  if (proof.format !== FORMAT) add(false, 'Unknown format', String(proof.format));
  try {
    const key = await crypto.subtle.importKey('jwk', proof.signature.publicKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, fromB64(proof.signature.value), new TextEncoder().encode(signedPart(proof)));
    add(ok, ok ? 'Signature valid' : 'Signature invalid', ok ? 'Signed by device key ' + keyId(proof.signature.publicKey) : 'The proof was changed after it was signed.');
  } catch (e) {
    add(false, 'Signature could not be checked', e.message);
  }
  const figures = cleanSummary(proof.summary);
  if (!figures || typeof proof.chain?.head !== 'string') {
    add(false, 'Figures could not be checked', 'The proof is damaged or was not made by Proof of Thought.');
    return { ok: false, checks, summary: null };
  }
  if (proof.level === 'full') {
    const chain = await verifyChain(proof.events || []);
    add(chain.ok && chain.head === proof.chain.head, chain.ok ? 'Record unaltered' : 'Record broken',
      chain.ok ? `${proof.events.length} events, each hashed into the one before` : `${chain.reason} at event ${chain.badIndex}`);
    if (chain.ok) {
      const again = await summarizeWithHash(proof.events);
      const same = canonical(again) === canonical(proof.summary);
      add(same, same ? 'Figures recomputed and match' : 'Figures do not match the record', same ? 'Replaying every event gives the same breakdown' : 'The summary was not produced from these events.');
    }
  } else {
    add(true, 'Summary card', 'The figures are as signed on the writer\u2019s device. The full proof file lets a reader recompute them from every edit.');
  }
  if (typeof liveText === 'string' && liveText.length) {
    const h = await sha256Hex(liveText);
    const same = h === figures.textHash;
    add(same, same ? 'Text matches the proof' : 'Text differs from the proof', same ? 'The text you pasted is exactly the signed version' : 'The pasted text is not the text this proof covers.');
  }
  add(figures.observed >= 95, `${figures.observed}% observed while written`, figures.observed >= 95 ? 'Nearly all text has a keystroke trail' : 'Some text appeared while nothing was recording.');
  checks.push({ ok: true, info: true, label: 'Date not independently confirmed', detail: dateNote(proof) });
  const fatal = checks.some((c) => !c.ok && /Signature invalid|Record broken|do not match|Unknown format|could not be checked/.test(c.label));
  return { ok: !fatal, checks, summary: figures };
}

// Figures from a proof file or link are someone else's data. Returns a copy
// with every figure checked to be a plain number, or null if any is not.
export function cleanSummary(s) {
  const number = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  if (!s || typeof s !== 'object' || !s.shares || typeof s.shares !== 'object') return null;
  const out = { textHash: String(s.textHash), shares: {} };
  for (const k of ['words', 'sessions', 'activeMinutes', 'aiInteractions', 'observed']) {
    if (!number(s[k])) return null;
    out[k] = s[k];
  }
  for (const c of CATEGORIES) {
    const v = s.shares[c] ?? 0;
    if (!number(v) || v > 100) return null;
    out.shares[c] = v;
  }
  return out;
}

function dateNote(proof) {
  if (proof.doc?.via === 'video') return 'This card came from a replay video. The video\u2019s publish date, where it was posted, shows when it was shared.';
  const t = typeof proof.createdAt === 'string' ? Date.parse(proof.createdAt) : NaN;
  const signed = Number.isNaN(t) ? '' : `Signed ${new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}, by the writer\u2019s own computer clock. `;
  return signed + 'No outside service confirms when the text was written.';
}

export function keyId(jwk) {
  return (jwk.x || '').slice(0, 4) + '\u2026' + (jwk.y || '').slice(-4);
}
