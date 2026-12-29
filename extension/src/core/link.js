// A summary card travels inside its link, after the '#', which browsers never
// send to the website. The signed summary proof is compressed and base64url
// encoded.

export const CARD_PAGE = 'https://bradnemer.github.io/proof-of-thought/card/';

// A card unpacks to a few kilobytes. Anything far larger is not a card, and a
// small link can unpack to hundreds of megabytes, so stop early.
export const MAX_CARD_BYTES = 256 * 1024;

async function pipe(bytes, stream, max = Infinity) {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel().catch(() => {});
      throw new Error('it holds far more data than a card should');
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const unpack = async (bytes) => JSON.parse(new TextDecoder().decode(await pipe(bytes, new DecompressionStream('deflate-raw'), MAX_CARD_BYTES)));

function b64(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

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
  if (q) return unpack(fromBase32(q[1]));
  const m = String(hash).match(/[#&]?p=([A-Za-z0-9_-]+)/);
  if (!m) throw new Error('This link does not contain a proof.');
  let s = m[1].replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return unpack(unb64(s));
}
