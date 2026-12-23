// OpenTimestamps: anchors a hash in Bitcoin through free public calendars.
// Reads and writes the standard .ots file format, so proofs can also be
// checked with the reference `ots` tool.
//
// A timestamp is a tree. Each node holds a message; operations (append,
// prepend, sha256...) lead from a node to child nodes, and attestations say
// where a message was recorded: "pending" at a calendar, or in the Merkle
// root of a Bitcoin block.

const HEADER_MAGIC = Uint8Array.from([0x00, 0x4f, 0x70, 0x65, 0x6e, 0x54, 0x69, 0x6d, 0x65, 0x73, 0x74, 0x61, 0x6d, 0x70, 0x73, 0x00, 0x00, 0x50, 0x72, 0x6f, 0x6f, 0x66, 0x00, 0xbf, 0x89, 0xe2, 0xe8, 0x84, 0xe8, 0x92, 0x94]);
const TAG_PENDING = '83dfe30d2ef90c8e';
const TAG_BITCOIN = '0588960d73d71901';

export const CALENDARS = ['https://a.pool.opentimestamps.org', 'https://b.pool.opentimestamps.org', 'https://a.pool.eternitywall.com'];
// Forging a header with this much proof of work costs about a third of a
// Bitcoin block reward at late-2026 difficulty.
export const MIN_DIFFICULTY = 5e13;

import { ripemd160 } from './ripemd160.js';

const OPS = {
  0x02: { name: 'sha1', hash: 'SHA-1' },
  0x03: { name: 'ripemd160' },
  0x08: { name: 'sha256', hash: 'SHA-256' },
  0x67: { name: 'keccak256' }, // likewise
  0xf0: { name: 'append', arg: true },
  0xf1: { name: 'prepend', arg: true },
  0xf2: { name: 'reverse' },
  0xf3: { name: 'hexlify' },
};

const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (s) => Uint8Array.from(s.match(/../g) || [], (h) => parseInt(h, 16));
const cat = (a, b) => {
  const o = new Uint8Array(a.length + b.length);
  o.set(a);
  o.set(b, a.length);
  return o;
};
const same = (a, b) => a.length === b.length && a.every((x, k) => x === b[k]);
const sha256 = async (b) => new Uint8Array(await crypto.subtle.digest('SHA-256', b));
const timed = (init = {}) => ({ ...init, signal: AbortSignal.timeout(15000) });

async function applyOp(op, msg) {
  const def = OPS[op.tag];
  if (op.tag === 0x03) return ripemd160(msg);
  if (def.hash) return new Uint8Array(await crypto.subtle.digest(def.hash, msg));
  if (op.tag === 0xf0) return cat(msg, op.arg);
  if (op.tag === 0xf1) return cat(op.arg, msg);
  if (op.tag === 0xf2) return msg.slice().reverse();
  if (op.tag === 0xf3) return new TextEncoder().encode(hex(msg));
  return null; // unsupported hash: the branch is kept but not followed
}

// ---------- byte reading and writing ----------

class Reader {
  constructor(bytes) {
    this.b = bytes;
    this.p = 0;
  }
  byte() {
    if (this.p >= this.b.length) throw new Error('The timestamp ends too early');
    return this.b[this.p++];
  }
  bytes(n) {
    if (this.p + n > this.b.length) throw new Error('The timestamp ends too early');
    const o = this.b.subarray(this.p, this.p + n);
    this.p += n;
    return o;
  }
  varuint() {
    let v = 0;
    let shift = 0;
    for (;;) {
      const b = this.byte();
      v += (b & 0x7f) * 2 ** shift;
      if (!(b & 0x80)) return v;
      shift += 7;
      if (shift > 49) throw new Error('Number too large');
    }
  }
  varbytes(max = 8192) {
    const n = this.varuint();
    if (n > max) throw new Error('Field too long');
    return this.bytes(n);
  }
}

class Writer {
  constructor() {
    this.parts = [];
  }
  byte(b) {
    this.parts.push(Uint8Array.of(b));
  }
  bytes(b) {
    this.parts.push(b);
  }
  varuint(v) {
    const out = [];
    do {
      let b = v % 128;
      v = Math.floor(v / 128);
      if (v) b |= 0x80;
      out.push(b);
    } while (v);
    this.parts.push(Uint8Array.from(out));
  }
  varbytes(b) {
    this.varuint(b.length);
    this.bytes(b);
  }
  done() {
    return this.parts.reduce((a, b) => cat(a, b), new Uint8Array(0));
  }
}

// ---------- the timestamp tree ----------

// Node: { msg, attestations: [...], ops: [{ tag, arg?, stamp }] }
export const node = (msg) => ({ msg, attestations: [], ops: [] });

function readAttestation(r) {
  const tag = hex(r.bytes(8));
  const payload = r.varbytes();
  const pr = new Reader(payload);
  if (tag === TAG_PENDING) return { type: 'pending', uri: new TextDecoder().decode(pr.varbytes(1000)) };
  if (tag === TAG_BITCOIN) return { type: 'bitcoin', height: pr.varuint() };
  return { type: 'unknown', tag, payload: hex(payload) };
}

function writeAttestation(w, a) {
  const p = new Writer();
  if (a.type === 'pending') {
    p.varbytes(new TextEncoder().encode(a.uri));
    w.bytes(unhex(TAG_PENDING));
  } else if (a.type === 'bitcoin') {
    p.varuint(a.height);
    w.bytes(unhex(TAG_BITCOIN));
  } else {
    p.bytes(unhex(a.payload));
    w.bytes(unhex(a.tag));
  }
  w.varbytes(p.done());
}

async function readNode(r, msg, depth = 0) {
  if (depth > 256) throw new Error('Timestamp nested too deeply');
  const n = node(msg);
  const one = async (tag) => {
    if (tag === 0x00) {
      n.attestations.push(readAttestation(r));
      return;
    }
    const def = OPS[tag];
    if (!def) throw new Error('Unknown operation 0x' + tag.toString(16));
    const op = { tag };
    if (def.arg) op.arg = r.varbytes(4096).slice();
    const next = msg ? await applyOp(op, msg) : null;
    op.stamp = await readNode(r, next, depth + 1);
    n.ops.push(op);
  };
  let tag = r.byte();
  while (tag === 0xff) {
    await one(r.byte());
    tag = r.byte();
  }
  await one(tag);
  return n;
}

const attKey = (a) => (a.type === 'bitcoin' ? TAG_BITCOIN + String(a.height).padStart(12, '0') : a.type === 'pending' ? TAG_PENDING + a.uri : a.tag + a.payload);
const opKey = (o) => o.tag.toString(16).padStart(2, '0') + (o.arg ? hex(o.arg) : '');

function writeNode(w, n) {
  const atts = [...n.attestations].sort((a, b) => (attKey(a) < attKey(b) ? -1 : 1));
  const ops = [...n.ops].sort((a, b) => (opKey(a) < opKey(b) ? -1 : 1));
  if (!atts.length && !ops.length) throw new Error('Empty timestamp');
  const writeOp = (o) => {
    w.byte(o.tag);
    if (OPS[o.tag].arg) w.varbytes(o.arg);
    writeNode(w, o.stamp);
  };
  atts.forEach((a, k) => {
    const last = k === atts.length - 1 && !ops.length;
    w.bytes(last ? Uint8Array.of(0x00) : Uint8Array.of(0xff, 0x00));
    writeAttestation(w, a);
  });
  ops.forEach((o, k) => {
    if (k < ops.length - 1) w.byte(0xff);
    writeOp(o);
  });
}

// Adds b's branches to a (both for the same message).
export function merge(a, b) {
  for (const att of b.attestations) if (!a.attestations.some((x) => attKey(x) === attKey(att))) a.attestations.push(att);
  for (const op of b.ops) {
    const mine = a.ops.find((x) => opKey(x) === opKey(op));
    if (mine) merge(mine.stamp, op.stamp);
    else a.ops.push(op);
  }
  return a;
}

// Keeps only the path to one Bitcoin attestation (the lowest block), dropping
// pending attestations and other calendars' branches. Returns null if the
// timestamp has not reached Bitcoin yet.
export function prune(n) {
  let best = null;
  const walk = (x, path) => {
    for (const a of x.attestations) if (a.type === 'bitcoin' && x.msg && (!best || a.height < best.att.height)) best = { att: a, path };
    x.ops.forEach((o) => walk(o.stamp, [...path, o]));
  };
  walk(n, []);
  if (!best) return null;
  const root = node(n.msg);
  let at = root;
  for (const o of best.path) {
    const next = node(o.stamp.msg);
    at.ops.push({ tag: o.tag, arg: o.arg, stamp: next });
    at = next;
  }
  at.attestations.push(best.att);
  return root;
}

// Every attestation with the message it attests.
export function* attestations(n) {
  for (const a of n.attestations) yield { msg: n.msg, att: a, node: n };
  for (const o of n.ops) yield* attestations(o.stamp);
}

// A bare timestamp, as calendars send it (no file header).
export const readTimestamp = (bytes, msg) => readNode(new Reader(bytes), msg);
export function writeTimestamp(n) {
  const w = new Writer();
  writeNode(w, n);
  return w.done();
}

// ---------- .ots files ----------

export async function readFile(bytes) {
  const r = new Reader(bytes);
  if (!same(r.bytes(HEADER_MAGIC.length), HEADER_MAGIC)) throw new Error('Not an OpenTimestamps file');
  if (r.varuint() !== 1) throw new Error('Unsupported OpenTimestamps version');
  const hashOp = r.byte();
  if (hashOp !== 0x08) throw new Error('Only SHA-256 timestamps are supported');
  const digest = r.bytes(32).slice();
  const root = await readNode(r, digest);
  if (r.p !== bytes.length) throw new Error('Unexpected data after the timestamp');
  return { digest, root };
}

export function writeFile({ digest, root }) {
  const w = new Writer();
  w.bytes(HEADER_MAGIC);
  w.varuint(1);
  w.byte(0x08);
  w.bytes(digest);
  writeNode(w, root);
  return w.done();
}

// ---------- calendars ----------

// Sends a commitment to calendars. A random nonce is appended first, so the
// calendars never see the record's hash itself. Returns .ots file bytes.
export async function stamp(digestHex, { calendars = CALENDARS, fetchFn = fetch, minAnswers = 1 } = {}) {
  const digest = unhex(digestHex);
  const root = node(digest);
  const nonce = crypto.getRandomValues(new Uint8Array(16));
  const withNonce = cat(digest, nonce);
  const commitment = await sha256(withNonce);
  const top = node(commitment);
  root.ops.push({ tag: 0xf0, arg: nonce, stamp: { msg: withNonce, attestations: [], ops: [{ tag: 0x08, stamp: top }] } });
  let answers = 0;
  const errors = [];
  await Promise.all(calendars.map(async (url) => {
    try {
      const res = await fetchFn(url.replace(/\/$/, '') + '/digest', timed({
        method: 'POST',
        headers: { Accept: 'application/vnd.opentimestamps.v1', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: commitment,
      }));
      if (!res.ok) throw new Error(`${url} answered ${res.status}`);
      const reply = await readNode(new Reader(new Uint8Array(await res.arrayBuffer())), commitment);
      merge(top, reply);
      answers++;
    } catch (e) {
      errors.push(String(e.message || e));
    }
  }));
  if (answers < minAnswers) throw new Error('No OpenTimestamps calendar answered: ' + errors.join('; '));
  return writeFile({ digest, root });
}

// Asks calendars whether pending attestations have reached Bitcoin.
// Returns { bytes, complete } where complete means a Bitcoin attestation exists.
export async function upgrade(bytes, { fetchFn = fetch } = {}) {
  const file = await readFile(bytes);
  let changed = false;
  for (const { msg, att, node: n } of [...attestations(file.root)]) {
    if (att.type !== 'pending' || !msg) continue;
    try {
      const res = await fetchFn(att.uri.replace(/\/$/, '') + '/timestamp/' + hex(msg), timed({ headers: { Accept: 'application/vnd.opentimestamps.v1' } }));
      if (!res.ok) continue; // still pending
      merge(n, await readNode(new Reader(new Uint8Array(await res.arrayBuffer())), msg));
      changed = true;
    } catch {
      // try again later
    }
  }
  const pruned = prune(file.root);
  if (pruned) return { bytes: writeFile({ digest: file.digest, root: pruned }), changed: true, complete: true, height: [...attestations(pruned)][0].att.height };
  return { bytes: changed ? writeFile(file) : bytes, changed, complete: false };
}

// ---------- Bitcoin block headers ----------

function bitsToTarget(bits) {
  const exp = BigInt(bits >>> 24);
  const mant = BigInt(bits & 0xffffff);
  return exp <= 3n ? mant >> (8n * (3n - exp)) : mant << (8n * (exp - 3n));
}

const MAX_TARGET = 0xffffn << 208n;

// Reads an 80-byte header and checks its proof of work.
export async function readHeader(headerHex) {
  const h = unhex(headerHex);
  if (h.length !== 80) throw new Error('A block header is 80 bytes');
  const dv = new DataView(h.buffer, h.byteOffset, 80);
  const hash = (await sha256(await sha256(h))).reverse();
  const bits = dv.getUint32(72, true);
  const target = bitsToTarget(bits);
  const value = BigInt('0x' + hex(hash));
  return {
    hash: hex(hash),
    merkleRoot: h.slice(36, 68),
    time: dv.getUint32(68, true) * 1000,
    powOk: target > 0n && value <= target,
    difficulty: target > 0n ? Number(MAX_TARGET / target) : 0,
  };
}

// Checks an anchor: the .ots file leads from the record hash to a Bitcoin
// attestation whose message is the given block header's Merkle root, and the
// header carries enough proof of work.
// anchor: { ots (base64), block: { height, header (hex) } }
export async function checkAnchor(anchor, headHex, { minDifficulty = MIN_DIFFICULTY } = {}) {
  const fail = (reason) => ({ ok: false, reason });
  try {
    const file = await readFile(Uint8Array.from(atob(anchor.ots), (c) => c.charCodeAt(0)));
    if (hex(file.digest) !== headHex) return fail('The Bitcoin anchor is for a different record');
    if (!anchor.block?.header) return fail('The Bitcoin anchor is still pending');
    const header = await readHeader(anchor.block.header);
    const hit = [...attestations(file.root)].find((a) => a.att.type === 'bitcoin' && a.att.height === anchor.block.height && a.msg && same(a.msg, header.merkleRoot));
    if (!hit) return fail('The anchor does not lead to that Bitcoin block');
    if (!header.powOk) return fail('The block header\u2019s proof of work is invalid');
    if (header.difficulty < minDifficulty) return fail('The block header does not carry enough proof of work to be a real Bitcoin block');
    return { ok: true, height: anchor.block.height, time: header.time, blockHash: header.hash, difficulty: header.difficulty };
  } catch (e) {
    return fail('Unreadable Bitcoin anchor: ' + e.message);
  }
}

// Finds the Bitcoin heights an .ots file reaches.
export async function bitcoinHeights(bytes) {
  const file = await readFile(bytes);
  return [...attestations(file.root)].filter((a) => a.att.type === 'bitcoin' && a.msg).map((a) => ({ height: a.att.height, merkleRoot: hex(a.msg) }));
}

// Asks a block explorer (Esplora API, as at blockstream.info or mempool.space)
// whether the block at this height has this hash, i.e. is in the main chain.
export async function confirmOnline(height, blockHash, { explorers = EXPLORERS, fetchFn = fetch } = {}) {
  for (const base of explorers) {
    try {
      const res = await fetchFn(`${base}/block-height/${height}`, timed());
      if (!res.ok) continue;
      const main = (await res.text()).trim();
      return { checked: true, inMainChain: main === blockHash, explorer: new URL(base).hostname };
    } catch {
      // next explorer
    }
  }
  return { checked: false };
}

export const EXPLORERS = ['https://blockstream.info/api', 'https://mempool.space/api'];

// Fetches the header of the block at a height, for storing with the anchor.
export async function fetchHeader(height, { explorers = EXPLORERS, fetchFn = fetch } = {}) {
  for (const base of explorers) {
    try {
      const h = await fetchFn(`${base}/block-height/${height}`, timed());
      if (!h.ok) continue;
      const hash = (await h.text()).trim();
      const res = await fetchFn(`${base}/block/${hash}/header`, timed());
      if (!res.ok) continue;
      const header = (await res.text()).trim();
      if ((await readHeader(header)).hash === hash) return header;
    } catch {
      // next explorer
    }
  }
  return null;
}

export { hex as toHex, unhex as fromHex };
