// Stand-ins for OpenTimestamps calendars and a Bitcoin block explorer, for
// tests. Headers are mined at the lowest difficulty, so a real checker
// rejects them for too little proof of work, as it should.

import { node, readTimestamp, writeTimestamp, toHex, fromHex } from '../../../src/core/ots.js';

const sha256 = async (b) => new Uint8Array(await crypto.subtle.digest('SHA-256', b));

async function mine(merkleRoot, time) {
  const h = new Uint8Array(80);
  const dv = new DataView(h.buffer);
  dv.setUint32(0, 2, true);
  h.set(merkleRoot, 36);
  dv.setUint32(68, Math.floor(time / 1000), true);
  dv.setUint32(72, 0x207fffff, true);
  for (let nonce = 0; ; nonce++) {
    dv.setUint32(76, nonce, true);
    const hash = (await sha256(await sha256(h))).reverse();
    if (hash[0] < 0x7f) return { header: toHex(h), hash: toHex(hash) };
  }
}

export function mockBitcoin({ calendarUrl, startHeight = 900000 } = {}) {
  const pending = new Set();
  const blocks = new Map(); // height -> { header, hash }
  let height = startHeight;
  return {
    blocks,
    // Calendar: POST /digest, GET /timestamp/<hex>
    // Explorer: GET /block-height/<n>, GET /block/<hash>/header
    async handle(method, path, body) {
      if (method === 'POST' && path.endsWith('/digest')) {
        const msg = new Uint8Array(body);
        const nonce = crypto.getRandomValues(new Uint8Array(8));
        const appended = new Uint8Array([...msg, ...nonce]);
        const top = await sha256(appended);
        pending.add(toHex(top));
        const n = node(msg);
        n.ops.push({ tag: 0xf0, arg: nonce, stamp: { msg: appended, attestations: [], ops: [{ tag: 0x08, stamp: { msg: top, attestations: [{ type: 'pending', uri: calendarUrl }], ops: [] } }] } });
        return { status: 200, body: writeTimestamp(n) };
      }
      let m = path.match(/\/timestamp\/([0-9a-f]+)$/);
      if (method === 'GET' && m) {
        if (!pending.has(m[1])) return { status: 404, body: 'Not found' };
        const msg = fromHex(m[1]);
        const root = await sha256(msg);
        const h = ++height;
        blocks.set(h, await mine(root, Date.now()));
        const n = node(msg);
        n.ops.push({ tag: 0x08, stamp: { msg: root, attestations: [{ type: 'bitcoin', height: h }], ops: [] } });
        await readTimestamp(writeTimestamp(n), msg); // self-check
        return { status: 200, body: writeTimestamp(n) };
      }
      m = path.match(/\/block-height\/(\d+)$/);
      if (method === 'GET' && m) {
        const b = blocks.get(Number(m[1]));
        return b ? { status: 200, body: b.hash } : { status: 404, body: 'Block not found' };
      }
      m = path.match(/\/block\/([0-9a-f]{64})\/header$/);
      if (method === 'GET' && m) {
        const b = [...blocks.values()].find((x) => x.hash === m[1]);
        return b ? { status: 200, body: b.header } : { status: 404, body: 'Block not found' };
      }
      return { status: 404, body: 'Not found' };
    },
    // A fetch() that answers from this stand-in.
    fetch(url, init = {}) {
      return this.handle(init.method || 'GET', new URL(url).pathname, init.body).then((r) => new Response(r.body, { status: r.status }));
    },
  };
}
