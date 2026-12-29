import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { fromExtension, pageSite, aiHost, siteOf, cleanEdits, cleanAi, AI_SITES } from '../src/guard.js';
import { decodeCard, encodeCard, encodeCardForQr, MAX_CARD_BYTES } from '../src/core/link.js';
import { signProof, verifyProof, cleanSummary, FORMAT } from '../src/core/proof.js';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
const summary = (shares = { h: 100 }) => ({ words: 3, sessions: 1, activeMinutes: 1, aiInteractions: 0, observed: 100, shares, textHash: 'x' });

async function signed(over = {}) {
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return signProof({ format: FORMAT, level: 'summary', doc: { title: 'T' }, summary: summary(), chain: { head: 'a', count: 1 }, createdAt: '2026-12-20T09:00:00Z', ...over }, k.privateKey, await crypto.subtle.exportKey('jwk', k.publicKey));
}

test('extension pages are recognised by origin, including those in tabs', () => {
  const ext = { id: ID, origin: `chrome-extension://${ID}` };
  assert.ok(fromExtension(ext, ID));
  assert.ok(fromExtension({ ...ext, tab: { id: 1 } }, ID));
  assert.ok(!fromExtension({ id: ID, origin: 'https://a.test', url: `chrome-extension://${ID}/x`, tab: {} }, ID));
  assert.ok(!fromExtension({ id: ID, url: `chrome-extension://${ID}/x` }, ID));
  assert.ok(!fromExtension({ ...ext, id: 'other' }, ID));
});

test('page messages speak only for their own site', () => {
  const page = { id: ID, tab: {}, frameId: 0, origin: 'https://a.test', url: 'https://b.test/x' };
  assert.equal(pageSite(page, ID), 'https://a.test');
  assert.equal(pageSite({ ...page, frameId: 3 }, ID), null);
  assert.equal(pageSite({ ...page, tab: undefined }, ID), null);
  assert.equal(pageSite({ ...page, origin: 'null', url: 'file:///home/a.html' }, ID), siteOf('file:///home/b.html'));
  assert.equal(aiHost('https://claude.ai'), 'claude.ai');
  assert.equal(aiHost('http://claude.ai'), null);
  assert.equal(aiHost('https://claude.ai.evil.test'), null);
});

test('only known event kinds and fields are kept', () => {
  assert.deepEqual(cleanEdits([{ type: 'edit', t: 1, pos: 0, del: 0, ins: 'a', kind: 'typed', h: 'x' }, { type: 'label', t: 1 }, null, { type: 'edit', t: 1, pos: '0', del: 0, ins: 'a', kind: 'typed' }]),
    [{ type: 'edit', t: 1, pos: 0, del: 0, ins: 'a', kind: 'typed' }]);
  assert.deepEqual(cleanEdits('no'), []);
  assert.equal(cleanAi({ type: 'ai_prompt', t: 1, id: 'c', text: 'hi', site: 'fake' }, 'claude.ai').site, 'claude.ai');
  assert.equal(cleanAi({ type: 'start', t: 1, text: '' }, 'claude.ai'), null);
});

test('the content script and the service worker agree on the AI sites', () => {
  const src = fs.readFileSync(new URL('../src/content/content.js', import.meta.url), 'utf8');
  const list = src.match(/const AI_SITES = \[(.*?)\]/s)[1].match(/'([^']+)'/g).map((s) => s.slice(1, -1));
  assert.deepEqual(list, AI_SITES);
});

test('card links survive a round trip, and oversized ones are refused', async () => {
  const p = await signed();
  assert.deepEqual(await decodeCard((await encodeCard(p)).split('/').pop()), p);
  assert.deepEqual(await decodeCard((await encodeCardForQr(p)).link.split('/').pop()), p);
  const bomb = zlib.deflateRawSync(Buffer.from(JSON.stringify({ a: 'A'.repeat(MAX_CARD_BYTES + 1) }))).toString('base64url');
  await assert.rejects(decodeCard('#p=' + bomb), /far more data/);
});

test('figures that are not plain numbers are refused, even when signed', async () => {
  for (const bad of ['10%;position:fixed', '10', Infinity, -1, 101, {}, [5]]) assert.equal(cleanSummary(summary({ h: bad })), null);
  const r = await verifyProof(await signed({ summary: summary({ h: '10%;background:url(https://x.test)' }) }));
  assert.equal(r.ok, false);
  assert.equal(r.summary, null);
  for (const junk of [null, {}, { summary: null }, 'text']) assert.equal((await verifyProof(junk)).ok, false);
});

test('proofs signed by version 0.1 with timestamps still check out, without a confirmed date', async () => {
  const p = await signed({ timestamps: [{ head: 'a', token: 'old', certs: [] }] });
  p.anchors = [{ head: 'a', ots: 'old' }];
  const r = await verifyProof(p);
  assert.equal(r.ok, true);
  assert.ok(r.checks.some((c) => c.info && c.label === 'Date not independently confirmed'));
  delete p.timestamps;
  assert.equal((await verifyProof(p)).ok, false);
});

test('the extension asks for no outside connections', () => {
  const m = JSON.parse(fs.readFileSync(new URL('../manifest.json', import.meta.url)));
  assert.equal(m.host_permissions, undefined);
  assert.match(m.content_security_policy.extension_pages, /connect-src 'self'/);
});
