// Builds, signs and checks a shareable proof file.

import { canonical, verifyChain, sha256Hex } from './chain.js';
import { replay } from './replay.js';
import { classify, CATEGORIES } from './classify.js';
import { signals } from './signals.js';
import { checkToken } from './tsa.js';
import { checkAnchor, confirmOnline } from './ots.js';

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
// roots: the pinned timestamp roots (see roots.js).
// online: also ask a block explorer whether an anchor's block is in Bitcoin's
// main chain. Without it, anchors are checked by proof of work alone.
export async function verifyProof(proof, liveText, { roots = [], online = false, fetchFn, minDifficulty } = {}) {
  const checks = [];
  const add = (ok, label, detail) => checks.push({ ok, label, detail });
  if (proof.format !== FORMAT) add(false, 'Unknown format', String(proof.format));
  try {
    const key = await crypto.subtle.importKey('jwk', proof.signature.publicKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, fromB64(proof.signature.value), new TextEncoder().encode(signedPart(proof)));
    add(ok, ok ? 'Signature valid' : 'Signature invalid', ok ? 'Signed by device key ' + keyId(proof.signature.publicKey) : 'The proof was changed after it was signed.');
  } catch (e) {
    add(false, 'Signature could not be checked', e.message);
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
    const same = h === proof.summary.textHash;
    add(same, same ? 'Text matches the proof' : 'Text differs from the proof', same ? 'The text you pasted is exactly the signed version' : 'The pasted text is not the text this proof covers.');
  }
  add(proof.summary.observed >= 95, `${proof.summary.observed}% observed while written`, proof.summary.observed >= 95 ? 'Nearly all text has a keystroke trail' : 'Some text appeared while nothing was recording.');
  const stamped = await checkStamps(proof, roots, add);
  const looked = {};
  const anchored = await checkAnchors(proof, add, { online, fetchFn, looked, minDifficulty });
  const fatal = checks.some((c) => !c.ok && /Signature invalid|Record broken|do not match|Unknown format|could not be checked/.test(c.label));
  return { ok: !fatal, checks, stamped, anchored, lookedUp: looked.host || null };
}

// Bitcoin anchors are not signed: each proves itself, through the block
// header's proof of work, and can only fail if changed.
async function checkAnchors(proof, add, { online, fetchFn, looked = {}, minDifficulty }) {
  const opts = minDifficulty === undefined ? {} : { minDifficulty };
  const anchors = proof.anchors || [];
  if (!anchors.length) return null;
  const heads = proof.level === 'full' ? new Map((proof.events || []).map((e) => [e.h, e.i + 1])) : null;
  const final = anchors.find((a) => a.head === proof.chain.head);
  let anchored = null;
  if (final) {
    if (!final.block) {
      add(false, 'Bitcoin anchor pending', 'It completes a few hours after writing. Export the proof again later to include it.');
    } else {
      const r = await checkAnchor(final, proof.chain.head, opts);
      if (!r.ok) {
        add(false, 'Bitcoin anchor not confirmed', r.reason);
      } else {
        const live = online ? await confirmOnline(r.height, r.blockHash, fetchFn ? { fetchFn } : {}) : { checked: false };
        if (live.checked) looked.host = live.explorer;
        const block = `block ${r.height.toLocaleString('en')}`;
        if (live.checked && !live.inMainChain) {
          add(false, 'Bitcoin anchor not in the main chain', `${live.explorer} reports a different ${block}.`);
        } else {
          anchored = r.time;
          add(true, `Anchored in Bitcoin, ${day(r.time)}`,
            `The record existed in this form before Bitcoin ${block} was mined (block times can be off by up to two hours). ` +
            (live.checked ? `${live.explorer} confirms the block is in Bitcoin’s main chain.` : 'Checked by the block’s proof of work, which would cost a fortune to fake.'));
        }
      }
    }
  }
  const earlier = anchors.filter((a) => a !== final && a.block);
  if (earlier.length && heads) {
    let good = 0;
    for (const a of earlier) if (heads.get(a.head) === a.index && (await checkAnchor(a, a.head, opts)).ok) good++;
    add(good === earlier.length, `${good} of ${earlier.length} earlier Bitcoin anchors confirmed`, 'Each anchors the record as it stood at the end of a session.');
  }
  return anchored;
}

export function keyId(jwk) {
  return (jwk.x || '').slice(0, 4) + '\u2026' + (jwk.y || '').slice(-4);
}

const day = (t) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

// Each timestamp covers the chain head at one moment. The last one should
// cover the head the proof states; earlier ones show the record grew over time.
async function checkStamps(proof, roots, add) {
  const stamps = proof.timestamps || [];
  if (!stamps.length) {
    if (proof.doc?.via === 'video') add(false, 'Not timestamped', 'This card came from a replay video. The video\u2019s publish date, where it was posted, shows when it was shared.');
    else add(false, 'Not timestamped', 'Nothing shows when this was written. The writer may have turned timestamps off, or the service could not be reached.');
    return null;
  }
  const heads = proof.level === 'full' ? new Map((proof.events || []).map((e) => [e.h, e.i + 1])) : null;
  let final = null;
  const earlier = [];
  for (const st of stamps) {
    const r = await checkToken(st.token, st.head, { roots, extra: st.certs || [] });
    const linked = st.head === proof.chain.head || (heads && heads.get(st.head) === st.index);
    if (st.head === proof.chain.head) final = r;
    else earlier.push({ r, linked });
  }
  let stamped = null;
  if (!final) {
    add(false, 'Final record not timestamped', 'The latest timestamp covers an earlier state of the record.');
  } else if (!final.ok) {
    add(false, 'Timestamp invalid', final.reason);
  } else if (!final.trusted) {
    add(false, `Timestamp from an unrecognised service: ${final.service}`, `Says ${day(final.time)}. This checker does not recognise the service, so the date is not confirmed.`);
  } else {
    stamped = final.time;
    add(true, `Timestamped ${day(final.time)}`, `By ${final.service}. The record existed in this form by then.`);
  }
  if (earlier.length) {
    if (!heads) {
      add(true, `${earlier.length} earlier session timestamp${earlier.length === 1 ? '' : 's'}`, 'They can be linked to this record only with the full proof file.');
    } else {
      const good = earlier.filter((e) => e.linked && e.r.ok && e.r.trusted);
      const times = good.map((e) => e.r.time).sort((a, b) => a - b);
      const ok = good.length === earlier.length;
      add(ok, `${good.length} of ${earlier.length} session timestamps confirmed`, times.length ? `From ${day(times[0])} to ${day(times[times.length - 1])}: the record grew over time.` : 'None could be confirmed.');
    }
  }
  return stamped;
}
