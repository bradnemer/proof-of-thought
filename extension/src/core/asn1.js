// Minimal DER reader and writer: enough for RFC 3161 timestamps and X.509.

export function read(bytes, pos = 0) {
  const tag = bytes[pos];
  if ((tag & 0x1f) === 0x1f) throw new Error('Long-form tags are not supported');
  let len = bytes[pos + 1];
  let hl = 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n === 0 || n > 4) throw new Error('Bad DER length');
    len = 0;
    for (let k = 0; k < n; k++) len = len * 256 + bytes[pos + 2 + k];
    hl = 2 + n;
  }
  const end = pos + hl + len;
  if (end > bytes.length) throw new Error('DER runs past the end of the data');
  return { bytes, tag, start: pos, vstart: pos + hl, end };
}

export const parse = (bytes) => read(bytes, 0);
export const tlv = (n) => n.bytes.subarray(n.start, n.end);
export const value = (n) => n.bytes.subarray(n.vstart, n.end);

export function children(n) {
  if (!(n.tag & 0x20)) throw new Error('Not a constructed DER value');
  const out = [];
  for (let p = n.vstart; p < n.end; ) {
    const c = read(n.bytes, p);
    out.push(c);
    p = c.end;
  }
  return out;
}

export function oid(n) {
  const v = value(n);
  const parts = [Math.floor(v[0] / 40), v[0] % 40];
  let acc = 0;
  for (let k = 1; k < v.length; k++) {
    acc = acc * 128 + (v[k] & 0x7f);
    if (!(v[k] & 0x80)) {
      parts.push(acc);
      acc = 0;
    }
  }
  return parts.join('.');
}

export function time(n) {
  const s = new TextDecoder().decode(value(n));
  let m;
  if (n.tag === 0x18 && (m = s.match(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\.\d+)?Z$/))) {
    return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], m[7] ? Math.round(parseFloat(m[7]) * 1000) : 0);
  }
  if (n.tag === 0x17 && (m = s.match(/^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)Z$/))) {
    const y = +m[1] < 50 ? 2000 + +m[1] : 1900 + +m[1];
    return Date.UTC(y, +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  }
  throw new Error('Unreadable time: ' + s);
}

export function equal(a, b) {
  if (a.length !== b.length) return false;
  for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return false;
  return true;
}

// ---- writing ----

function lengthBytes(n) {
  if (n < 0x80) return [n];
  const out = [];
  while (n > 0) {
    out.unshift(n & 0xff);
    n = Math.floor(n / 256);
  }
  return [0x80 | out.length, ...out];
}

export function enc(tag, content) {
  const c = content instanceof Uint8Array ? content : Uint8Array.from(content);
  const head = [tag, ...lengthBytes(c.length)];
  const out = new Uint8Array(head.length + c.length);
  out.set(head, 0);
  out.set(c, head.length);
  return out;
}

export function concat(parts) {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export const seq = (...parts) => enc(0x30, concat(parts));
export const octets = (b) => enc(0x04, b);
export const nul = () => enc(0x05, []);
export const bool = (v) => enc(0x01, [v ? 0xff : 0]);

export function int(v) {
  let b = typeof v === 'number' ? Uint8Array.from(v === 0 ? [0] : bigEndian(v)) : v;
  while (b.length > 1 && b[0] === 0 && !(b[1] & 0x80)) b = b.subarray(1);
  if (b[0] & 0x80) b = concat([Uint8Array.of(0), b]);
  return enc(0x02, b);
}

function bigEndian(n) {
  const out = [];
  while (n > 0) {
    out.unshift(n & 0xff);
    n = Math.floor(n / 256);
  }
  return out;
}

export function oidEnc(dotted) {
  const p = dotted.split('.').map(Number);
  const out = [p[0] * 40 + p[1]];
  for (const n of p.slice(2)) {
    const b = [n & 0x7f];
    let r = Math.floor(n / 128);
    while (r > 0) {
      b.unshift((r & 0x7f) | 0x80);
      r = Math.floor(r / 128);
    }
    out.push(...b);
  }
  return enc(0x06, out);
}

export const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
export const unhex = (s) => Uint8Array.from(s.match(/../g) || [], (h) => parseInt(h, 16));

export function b64(bytes) {
  let s = '';
  for (let k = 0; k < bytes.length; k += 0x8000) s += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
  return btoa(s);
}

export const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
