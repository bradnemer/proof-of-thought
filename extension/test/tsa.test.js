import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildRequest, tokenFromResponse, checkToken, readCert, issuerUrl } from '../src/core/tsa.js';
import { b64, unb64 } from '../src/core/asn1.js';

const dir = new URL('./fixtures/tsa/', import.meta.url).pathname;
const pemToDer = (file) => unb64(fs.readFileSync(dir + file, 'utf8').replace(/-----[^-]+-----|\s/g, ''));
const root = { name: 'Test Root', spki: b64(readCert(pemToDer('root.pem')).spki) };
const intermediate = b64(fs.readFileSync(dir + 'int.der'));
const HASH = 'c1cda26362828b69266512052b97cb3729e3b052e4ade47c0a1e3383defe73c7';
const token = b64(tokenFromResponse(fs.readFileSync(dir + 'fixed-reply.der')));

test('a token chained to a pinned root is trusted', async () => {
  const r = await checkToken(token, HASH, { roots: [root], extra: [intermediate] });
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.trusted, true);
  assert.equal(r.service, 'Test Timestamp Service');
  assert.ok(r.time > Date.UTC(2026, 0, 1));
});

test('a valid token from an unknown service is not trusted', async () => {
  const missingLink = await checkToken(token, HASH, { roots: [root] });
  assert.equal(missingLink.ok, true);
  assert.equal(missingLink.trusted, false);
  const otherRoot = await checkToken(token, HASH, { roots: [], extra: [intermediate] });
  assert.equal(otherRoot.trusted, false);
});

test('a token for another hash, or altered, fails', async () => {
  const other = await checkToken(token, '00'.repeat(32), { roots: [root], extra: [intermediate] });
  assert.equal(other.ok, false);
  assert.match(other.reason, /different record/);
  const bytes = unb64(token);
  const at = Buffer.from(bytes).indexOf(Buffer.from(HASH, 'hex'));
  bytes[at + 40] ^= 1; // a byte of the signed time-stamp info after the hash
  const altered = await checkToken(b64(bytes), HASH, { roots: [root], extra: [intermediate] });
  assert.equal(altered.ok, false);
});

test('the certificate names where to fetch its issuer', () => {
  assert.equal(issuerUrl(readCert(pemToDer('tsa.pem'))), 'http://localhost/test-intermediate.der');
});

test('our request is accepted by a standard timestamp authority', async (t) => {
  try {
    execFileSync('openssl', ['version']);
  } catch {
    return t.skip('openssl not installed');
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tsa-'));
  const hash = 'ab'.repeat(32);
  fs.writeFileSync(path.join(tmp, 'q.der'), buildRequest(hash));
  execFileSync(dir + 'reply.sh', [path.join(tmp, 'q.der'), path.join(tmp, 'r.der')]);
  const tok = b64(tokenFromResponse(fs.readFileSync(path.join(tmp, 'r.der'))));
  const r = await checkToken(tok, hash, { roots: [root], extra: [intermediate] });
  assert.equal(r.trusted, true, r.reason);
});

import { seal } from '../src/core/chain.js';
import { summarizeWithHash, signProof, verifyProof, FORMAT } from '../src/core/proof.js';
import { encodeCard, decodeCard } from '../src/core/link.js';

function stampWithOpenssl(head) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tsa-'));
  fs.writeFileSync(path.join(tmp, 'q.der'), buildRequest(head));
  execFileSync(dir + 'reply.sh', [path.join(tmp, 'q.der'), path.join(tmp, 'r.der')]);
  return b64(tokenFromResponse(fs.readFileSync(path.join(tmp, 'r.der'))));
}

async function timestampedProof(level) {
  const typed = [...'Hello there. '].map((ch, k) => ({ type: 'edit', t: 1000 + k * 200, pos: k, del: 0, ins: ch, kind: 'typed' }));
  const { events: first, head: h1 } = await seal([{ type: 'start', t: 0 }, ...typed.slice(0, 6)]);
  const { events: rest, head } = await seal(typed.slice(6), h1, first.length);
  const events = [...first, ...rest];
  const stamps = [
    { head: h1, index: first.length, token: stampWithOpenssl(h1), certs: [intermediate] },
    { head, index: events.length, token: stampWithOpenssl(head), certs: [intermediate] },
  ];
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const proof = {
    format: FORMAT,
    level,
    doc: { title: 'Test' },
    summary: await summarizeWithHash(events),
    chain: { head, count: events.length },
    timestamps: level === 'full' ? stamps : stamps.slice(1),
    createdAt: new Date().toISOString(),
  };
  const signed = await signProof(proof, keys.privateKey, await crypto.subtle.exportKey('jwk', keys.publicKey));
  if (level === 'full') signed.events = events;
  return signed;
}

test('a full proof confirms its session timestamps', async (t) => {
  try { execFileSync('openssl', ['version']); } catch { return t.skip('openssl not installed'); }
  const proof = await timestampedProof('full');
  const r = await verifyProof(proof, 'Hello there. ', { roots: [root] });
  const labels = r.checks.map((c) => `${c.ok ? 'ok' : 'NO'} ${c.label}`);
  assert.equal(r.ok, true, labels.join('\n'));
  assert.ok(r.stamped);
  assert.ok(labels.some((l) => l.startsWith('ok Timestamped')), labels.join('\n'));
  assert.ok(labels.includes('ok 1 of 1 session timestamps confirmed'), labels.join('\n'));
  assert.ok(labels.includes('ok Text matches the proof'));
});

test('a summary card survives its link and is checked against pinned roots', async (t) => {
  try { execFileSync('openssl', ['version']); } catch { return t.skip('openssl not installed'); }
  const proof = await timestampedProof('summary');
  const link = await encodeCard(proof, 'https://example.test/card/');
  assert.match(link, /^https:\/\/example\.test\/card\/#p=[A-Za-z0-9_-]+$/);
  const back = await decodeCard(link.slice(link.indexOf('#')));
  assert.deepEqual(back, proof);
  const trusted = await verifyProof(back, undefined, { roots: [root] });
  assert.ok(trusted.stamped);
  // The same card checked against the real pinned roots: valid, but the
  // test service is not recognised, so the date is not confirmed.
  const unknown = await verifyProof(back, undefined, { roots: [] });
  assert.equal(unknown.stamped, null);
  assert.ok(unknown.checks.some((c) => !c.ok && /unrecognised service/.test(c.label)));
  // Changing a figure breaks the signature.
  back.summary.shares.h = 1;
  assert.equal((await verifyProof(back, undefined, { roots: [root] })).ok, false);
});

test('a proof without timestamps says so', async () => {
  const { events, head } = await seal([{ type: 'start', t: 0 }, { type: 'edit', t: 1, pos: 0, del: 0, ins: 'Hi', kind: 'typed' }]);
  const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const proof = await signProof({ format: FORMAT, level: 'summary', doc: { title: 'T' }, summary: await summarizeWithHash(events), chain: { head, count: 2 }, timestamps: [], createdAt: 'now' }, keys.privateKey, await crypto.subtle.exportKey('jwk', keys.publicKey));
  const r = await verifyProof(proof, undefined, { roots: [root] });
  assert.ok(r.checks.some((c) => c.label === 'Not timestamped'));
  assert.equal(r.ok, true);
});
