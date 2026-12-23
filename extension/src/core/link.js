// A summary card travels inside its link, after the '#', which browsers never
// send to the website. The signed summary proof is compressed and base64url
// encoded.

import { b64, unb64 } from './asn1.js';

export const CARD_PAGE = 'https://bradnemer.github.io/proof-of-thought/card/';

async function pipe(bytes, stream) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

// Base32 (RFC 4648, upper case, no padding) fits a QR code's compact
// alphanumeric mode, which stores it about 20% tighter than base64.
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function toBase32(bytes) {
  let out = '';
  let bits = 0;
  let acc = 0;
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(acc >> (bits - 5)) & 31];
      bits -= 5;
    }
    acc &= (1 << bits) - 1;
  }
  if (bits) out += B32[(acc << (5 - bits)) & 31];
  return out;
}

function fromBase32(s) {
  const out = [];
  let bits = 0;
  let acc = 0;
  for (const ch of s.toUpperCase()) {
    const v = B32.indexOf(ch);
    if (v < 0) throw new Error('Damaged link');
    acc = (acc << 5) | v;
    bits += 5;
    if (bits >= 8) {
      out.push((acc >> (bits - 8)) & 255);
      bits -= 8;
    }
    acc &= (1 << bits) - 1;
  }
  return Uint8Array.from(out);
}

// For QR codes: the page address and the proof, kept apart so the proof can
// use the alphanumeric mode.
export async function encodeCardForQr(proof, base = CARD_PAGE) {
  const packed = await pipe(new TextEncoder().encode(JSON.stringify(proof)), new CompressionStream('deflate-raw'));
  const prefix = base + '#q=';
  const payload = toBase32(packed);
  return { link: prefix + payload, prefix, payload };
}

export async function encodeCard(proof, base = CARD_PAGE) {
  const packed = await pipe(new TextEncoder().encode(JSON.stringify(proof)), new CompressionStream('deflate-raw'));
  return base + '#p=' + b64(packed).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function decodeCard(hash) {
  const q = String(hash).match(/[#&]?q=([A-Za-z2-7]+)/);
  if (q) {
    const raw = await pipe(fromBase32(q[1]), new DecompressionStream('deflate-raw'));
    return JSON.parse(new TextDecoder().decode(raw));
  }
  const m = String(hash).match(/[#&]?p=([A-Za-z0-9_-]+)/);
  if (!m) throw new Error('This link does not contain a proof.');
  let s = m[1].replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const raw = await pipe(unb64(s), new DecompressionStream('deflate-raw'));
  return JSON.parse(new TextDecoder().decode(raw));
}
