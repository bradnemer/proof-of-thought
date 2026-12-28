import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readFile, writeFile, stamp, upgrade, checkAnchor, readHeader, prune, bitcoinHeights, toHex } from '../src/core/ots.js';
import { ripemd160 } from '../src/core/ripemd160.js';
import { mockBitcoin } from './fixtures/ots/mock.js';
import { verifyProof } from '../src/core/proof.js';

// The OpenTimestamps project's own example: hello-world.txt, anchored in
// Bitcoin block 358391. The header is the real one from that block.
const EXAMPLE = new Uint8Array(fs.readFileSync(new URL('./fixtures/ots/hello-world.txt.ots', import.meta.url)));
const EXAMPLE_DIGEST = '03ba204e50d126e4674c005e04d82e84c21366780af1f43bd54a37816b6ab340';
const HEADER_358391 = '02000000b96394585a281b7e5f438fd1c9ed492645a1fd61cb3802040000000000000000007ee445d23ad061af4a36b809501fab1ac4f2d7e7a739817dd0cbb7ec661b8a1e376755f58616186272def6';
const b64 = (b) => Buffer.from(b).toString('base64');

test('RIPEMD-160 matches the published test vectors', () => {
  const h = (s) => toHex(ripemd160(new TextEncoder().encode(s)));
  assert.equal(h(''), '9c1185a5c5e9fc54612808977ee8f548b2258d31');
  assert.equal(h('abc'), '8eb208f7e05d987a9b044a8e98c6b087f15a0bfc');
  assert.equal(h('message digest'), '5d0689ef49d2fae572b881b123a85ffa21595f36');
  assert.equal(h('1234567890'.repeat(8)), '9b752e45573d4b39f4dbd3323cab82bf63326bfb');
});

test('reads and rewrites a real .ots file byte for byte', async () => {
  const f = await readFile(EXAMPLE);
  assert.equal(toHex(f.digest), EXAMPLE_DIGEST);
  assert.deepEqual(writeFile(f), EXAMPLE);
  assert.deepEqual(await bitcoinHeights(EXAMPLE), [{ height: 358391, merkleRoot: '007ee445d23ad061af4a36b809501fab1ac4f2d7e7a739817dd0cbb7ec661b8a' }]);
});

test('real block header: hash and proof of work', async () => {
  const h = await readHeader(HEADER_358391);
  assert.equal(h.hash, '000000000000000003e892881a8cdcdc117c06d444057c98b6f04a9ee75a2319');
  assert.ok(h.powOk);
  assert.ok(h.difficulty > 4e10);
  assert.equal(new Date(h.time).toISOString(), '2015-05-28T15:41:18.000Z');
});

test('a real anchor checks, and pruning keeps it valid', async () => {
  // Block 358391 is from 2015, when difficulty was far lower than today's floor.
  const opts = { minDifficulty: 1e10 };
  const r = await checkAnchor({ ots: b64(EXAMPLE), block: { height: 358391, header: HEADER_358391 } }, EXAMPLE_DIGEST, opts);
  assert.ok(r.ok, r.reason);
  assert.equal(r.height, 358391);
  const f = await readFile(EXAMPLE);
  const small = writeFile({ digest: f.digest, root: prune(f.root) });
  assert.ok(small.length <= EXAMPLE.length);
  assert.ok((await checkAnchor({ ots: b64(small), block: { height: 358391, header: HEADER_358391 } }, EXAMPLE_DIGEST, opts)).ok);
});

test('anchors fail for the wrong record, a changed header or too little work', async () => {
  const anchor = { ots: b64(EXAMPLE), block: { height: 358391, header: HEADER_358391 } };
  assert.match((await checkAnchor(anchor, 'ab'.repeat(32))).reason, /different record/);
  const bent = HEADER_358391.slice(0, -2) + '00';
  assert.equal((await checkAnchor({ ...anchor, block: { ...anchor.block, header: bent } }, EXAMPLE_DIGEST, { minDifficulty: 1 })).ok, false);
  assert.match((await checkAnchor({ ...anchor, block: { ...anchor.block, height: 358392 } }, EXAMPLE_DIGEST, { minDifficulty: 1 })).reason, /does not lead/);
  // Today's floor rejects a 2015 block, and so does any test header.
  assert.match((await checkAnchor(anchor, EXAMPLE_DIGEST)).reason, /enough proof of work/);
  assert.match((await checkAnchor({ ots: anchor.ots }, EXAMPLE_DIGEST)).reason, /pending/);
});

test('stamp at a calendar, upgrade once it reaches a block, then check', async () => {
  const btc = mockBitcoin({ calendarUrl: 'https://calendar.test' });
  const head = 'cd'.repeat(32);
  const pending = await stamp(head, { calendars: ['https://calendar.test'], fetchFn: btc.fetch.bind(btc) });
  assert.equal(toHex((await readFile(pending)).digest), head);
  assert.deepEqual(await bitcoinHeights(pending), []);
  const up = await upgrade(pending, { fetchFn: btc.fetch.bind(btc) });
  assert.ok(up.complete);
  const header = btc.blocks.get(up.height).header;
  const anchor = { ots: b64(up.bytes), block: { height: up.height, header } };
  assert.ok((await checkAnchor(anchor, head, { minDifficulty: 0 })).ok);
  assert.match((await checkAnchor(anchor, head)).reason, /enough proof of work/);
});

test('stamping fails cleanly when no calendar answers', async () => {
  await assert.rejects(stamp('00'.repeat(32), { calendars: ['https://down.test'], fetchFn: async () => new Response('', { status: 503 }) }), /No OpenTimestamps calendar answered/);
});

test('proof checks show an anchor, and an explorer can confirm or contradict it', async () => {
  // An unsigned stand-in proof whose record head is the example's digest.
  const proof = { format: 'proof-of-thought/0.1', level: 'summary', doc: { title: 't' }, summary: { observed: 100 }, chain: { head: EXAMPLE_DIGEST, count: 1 },
    signature: { publicKey: {}, value: '' }, anchors: [{ head: EXAMPLE_DIGEST, index: 1, ots: b64(EXAMPLE), block: { height: 358391, header: HEADER_358391 } }] };
  const explorer = (hash) => async () => new Response(hash);
  let r = await verifyProof(proof, undefined, { minDifficulty: 1e10, online: true, fetchFn: explorer('000000000000000003e892881a8cdcdc117c06d444057c98b6f04a9ee75a2319') });
  const line = r.checks.find((c) => /Bitcoin/.test(c.label));
  assert.match(line.label, /^Anchored in Bitcoin/);
  assert.match(line.detail, /confirms the block is in Bitcoin/);
  assert.equal(r.anchored, Date.parse('2015-05-28T15:41:18Z'));
  assert.equal(r.lookedUp, 'blockstream.info');
  r = await verifyProof(proof, undefined, { minDifficulty: 1e10, online: true, fetchFn: explorer('00'.repeat(32)) });
  assert.match(r.checks.find((c) => /Bitcoin/.test(c.label)).label, /not in the main chain/);
  assert.equal(r.anchored, null);
  r = await verifyProof(proof, undefined, { minDifficulty: 1e10 });
  assert.match(r.checks.find((c) => /Bitcoin/.test(c.label)).detail, /proof of work/);
  assert.equal(r.lookedUp, null);
});
