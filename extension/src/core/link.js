// A summary card travels inside its link, after the '#', which browsers never
// send to the website. The signed summary proof is compressed and base64url
// encoded.

import { b64, unb64 } from './asn1.js';

export const CARD_PAGE = 'https://bradnemer.github.io/proof-of-thought/card/';

async function pipe(bytes, stream) {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

export async function encodeCard(proof, base = CARD_PAGE) {
  const packed = await pipe(new TextEncoder().encode(JSON.stringify(proof)), new CompressionStream('deflate-raw'));
  return base + '#p=' + b64(packed).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function decodeCard(hash) {
  const m = String(hash).match(/[#&]?p=([A-Za-z0-9_-]+)/);
  if (!m) throw new Error('This link does not contain a proof.');
  let s = m[1].replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const raw = await pipe(unb64(s), new DecompressionStream('deflate-raw'));
  return JSON.parse(new TextDecoder().decode(raw));
}
