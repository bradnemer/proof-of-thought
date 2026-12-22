// RFC 3161 timestamps. The request carries only a SHA-256 hash; the reply is
// a token signed by the timestamp service. Checking a token needs no network:
// the signer's certificate chain must end at one of the pinned root keys.

import { parse, children, tlv, value, oid, time, equal, seq, octets, nul, bool, int, oidEnc, hex, unhex, b64, unb64 } from './asn1.js';

const OID = {
  sha256: '2.16.840.1.101.3.4.2.1',
  sha384: '2.16.840.1.101.3.4.2.2',
  sha512: '2.16.840.1.101.3.4.2.3',
  signedData: '1.2.840.113549.1.7.2',
  tstInfo: '1.2.840.113549.1.9.16.1.4',
  messageDigest: '1.2.840.113549.1.9.4',
  rsa: '1.2.840.113549.1.1.1',
  ec: '1.2.840.10045.2.1',
  cn: '2.5.4.3',
  ski: '2.5.29.14',
  aia: '1.3.6.1.5.5.7.1.1',
  caIssuers: '1.3.6.1.5.5.7.48.2',
};
const HASH = {
  [OID.sha256]: 'SHA-256', [OID.sha384]: 'SHA-384', [OID.sha512]: 'SHA-512',
  '1.2.840.113549.1.1.11': 'SHA-256', '1.2.840.113549.1.1.12': 'SHA-384', '1.2.840.113549.1.1.13': 'SHA-512',
  '1.2.840.10045.4.3.2': 'SHA-256', '1.2.840.10045.4.3.3': 'SHA-384', '1.2.840.10045.4.3.4': 'SHA-512',
};
const CURVE = { '1.2.840.10045.3.1.7': ['P-256', 32], '1.3.132.0.34': ['P-384', 48], '1.3.132.0.35': ['P-521', 66] };
const TIMESTAMPING_EKU = unhex('06082b06010505070308');

// ---------- request and response ----------

export function buildRequest(hashHex) {
  const nonce = crypto.getRandomValues(new Uint8Array(8));
  nonce[0] &= 0x7f;
  return seq(int(1), seq(seq(oidEnc(OID.sha256), nul()), octets(unhex(hashHex))), int(nonce), bool(true));
}

// Returns the token (a CMS ContentInfo) from a TimeStampResp.
export function tokenFromResponse(der) {
  const kids = children(parse(der));
  const status = value(children(kids[0])[0]);
  const code = status[status.length - 1];
  if (code > 1 || !kids[1]) throw new Error(`The timestamp service refused the request (status ${code})`);
  return tlv(kids[1]).slice();
}

// ---------- certificates ----------

export function readCert(der) {
  const cert = parse(der);
  const [tbs, sigAlg, sigVal] = children(cert);
  const t = children(tbs);
  const o = t[0].tag === 0xa0 ? 1 : 0;
  const validity = children(t[o + 3]);
  const exts = t.find((n) => n.tag === 0xa3);
  const ext = {};
  if (exts) {
    for (const e of children(children(exts)[0])) {
      const parts = children(e);
      ext[oid(parts[0])] = value(parts[parts.length - 1]);
    }
  }
  return {
    der,
    tbs: tlv(tbs),
    serial: value(t[o]),
    issuer: tlv(t[o + 2]),
    subject: tlv(t[o + 4]),
    spki: tlv(t[o + 5]),
    notBefore: time(validity[0]),
    notAfter: time(validity[1]),
    sigAlg: oid(children(sigAlg)[0]),
    sig: value(sigVal).subarray(1),
    ext,
    name: commonName(t[o + 4]),
  };
}

function commonName(nameNode) {
  for (const rdn of children(nameNode)) {
    for (const atv of children(rdn)) {
      const [k, v] = children(atv);
      if (oid(k) === OID.cn) return new TextDecoder().decode(value(v));
    }
  }
  return 'unnamed';
}

// Where to download the issuer's certificate, if the token does not include it.
export function issuerUrl(cert) {
  const aia = cert.ext[OID.aia];
  if (!aia) return null;
  for (const ad of children(parse(aia))) {
    const [method, loc] = children(ad);
    if (oid(method) === OID.caIssuers && loc.tag === 0x86) return new TextDecoder().decode(value(loc));
  }
  return null;
}

async function importKey(spki, hash) {
  const alg = children(children(parse(spki))[0]);
  const kind = oid(alg[0]);
  if (kind === OID.rsa) {
    return { key: await crypto.subtle.importKey('spki', spki, { name: 'RSASSA-PKCS1-v1_5', hash }, false, ['verify']), alg: { name: 'RSASSA-PKCS1-v1_5' } };
  }
  if (kind === OID.ec) {
    const curve = CURVE[oid(alg[1])];
    if (!curve) throw new Error('Unsupported curve');
    return { key: await crypto.subtle.importKey('spki', spki, { name: 'ECDSA', namedCurve: curve[0] }, false, ['verify']), alg: { name: 'ECDSA', hash }, size: curve[1] };
  }
  throw new Error('Unsupported key type ' + kind);
}

// ECDSA signatures in certificates are DER; WebCrypto wants r || s.
function rawEcdsa(der, size) {
  const [r, s] = children(parse(der)).map((n) => {
    let v = value(n);
    while (v.length > size && v[0] === 0) v = v.subarray(1);
    const out = new Uint8Array(size);
    out.set(v, size - v.length);
    return out;
  });
  const out = new Uint8Array(size * 2);
  out.set(r, 0);
  out.set(s, size);
  return out;
}

async function verifySig(spki, hash, sig, data) {
  if (!hash) throw new Error('Unsupported signature algorithm');
  const k = await importKey(spki, hash);
  return crypto.subtle.verify(k.alg, k.key, k.size ? rawEcdsa(sig, k.size) : sig, data);
}

async function spkiHash(spki) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', spki)));
}

// ---------- token check ----------

// roots: [{ name, spki (base64 DER) }]. extra: more certificates (base64 DER)
// that help build the chain. Returns { ok, trusted, time, service, reason }.
export async function checkToken(tokenB64, expectedHashHex, { roots = [], extra = [] } = {}) {
  const fail = (reason, more = {}) => ({ ok: false, trusted: false, reason, ...more });
  let token;
  try {
    token = unb64(tokenB64);
    const [type, wrapped] = children(parse(token));
    if (oid(type) !== OID.signedData) return fail('Not a signed timestamp');
    const sd = children(children(wrapped)[0]);
    const encap = children(sd[2]);
    if (oid(encap[0]) !== OID.tstInfo) return fail('Not a timestamp token');
    const tstInfo = value(children(encap[1])[0]);
    const tst = children(parse(tstInfo));
    const imprint = children(tst[2]);
    const imprintAlg = oid(children(imprint[0])[0]);
    const imprintHash = hex(value(imprint[1]));
    const when = time(tst[4]);
    if (imprintAlg !== OID.sha256 || imprintHash !== expectedHashHex) return fail('The timestamp is for a different record', { time: when });

    const certNode = sd.find((n) => n.tag === 0xa0);
    const pool = [...(certNode ? children(certNode).map((c) => tlv(c).slice()) : []), ...extra.map(unb64)].map(readCert);

    const si = children(children(sd[sd.length - 1])[0]);
    let p = 1;
    const sid = si[p++];
    const digestHash = HASH[oid(children(si[p++])[0])];
    const attrs = si[p].tag === 0xa0 ? si[p++] : null;
    const sigAlg = oid(children(si[p++])[0]);
    const signature = value(si[p]);

    let signer;
    if (sid.tag === 0x80) {
      const ski = value(sid);
      signer = pool.find((c) => c.ext[OID.ski] && equal(value(parse(c.ext[OID.ski])), ski));
    } else {
      const [iss, ser] = children(sid);
      signer = pool.find((c) => equal(c.issuer, tlv(iss)) && equal(c.serial, value(ser)));
    }
    if (!signer) return fail('The timestamp does not include the service\u2019s certificate', { time: when });

    if (!attrs) return fail('Unsupported timestamp format', { time: when });
    let digestOk = false;
    for (const a of children(attrs)) {
      const [k, vals] = children(a);
      if (oid(k) !== OID.messageDigest) continue;
      const want = value(children(vals)[0]);
      const got = new Uint8Array(await crypto.subtle.digest(digestHash, tstInfo));
      digestOk = equal(want, got);
    }
    if (!digestOk) return fail('The timestamp was altered', { time: when });
    const signedAttrs = tlv(attrs).slice();
    signedAttrs[0] = 0x31;
    const sigHash = sigAlg === OID.rsa ? digestHash : HASH[sigAlg];
    if (!(await verifySig(signer.spki, sigHash, signature, signedAttrs))) return fail('The timestamp signature is invalid', { time: when });
    if (when < signer.notBefore || when > signer.notAfter) return fail('The service\u2019s certificate was not valid at that time', { time: when });
    if (!hasTimestampingUse(signer)) return fail('The certificate is not for timestamping', { time: when });

    const trusted = await chainToRoot(signer, pool, roots);
    return { ok: true, trusted, time: when, service: signer.name, reason: trusted ? null : 'Signed by a service this checker does not recognise' };
  } catch (e) {
    return fail('Unreadable timestamp: ' + e.message);
  }
}

function hasTimestampingUse(cert) {
  const eku = cert.ext['2.5.29.37'];
  if (!eku) return false;
  for (let k = 0; k + TIMESTAMPING_EKU.length <= eku.length; k++) {
    if (equal(eku.subarray(k, k + TIMESTAMPING_EKU.length), TIMESTAMPING_EKU)) return true;
  }
  return false;
}

async function chainToRoot(cert, pool, roots) {
  const pinned = new Set(await Promise.all(roots.map((r) => spkiHash(unb64(r.spki)))));
  for (let depth = 0; depth < 6; depth++) {
    if (pinned.has(await spkiHash(cert.spki))) return true;
    // Signed directly by a pinned root?
    for (const r of roots) {
      try {
        if (await verifySig(unb64(r.spki), HASH[cert.sigAlg], cert.sig, cert.tbs)) return true;
      } catch {}
    }
    const issuer = pool.find((c) => c !== cert && equal(c.subject, cert.issuer));
    if (!issuer) return false;
    try {
      if (!(await verifySig(issuer.spki, HASH[cert.sigAlg], cert.sig, cert.tbs))) return false;
    } catch {
      return false;
    }
    cert = issuer;
  }
  return false;
}

// Issuer certificates the token's chain is missing, as download links.
export async function missingIssuerUrls(tokenB64, extra = [], roots = []) {
  const [, wrapped] = children(parse(unb64(tokenB64)));
  const certNode = children(children(wrapped)[0]).find((n) => n.tag === 0xa0);
  const pool = [...(certNode ? children(certNode).map((c) => tlv(c).slice()) : []), ...extra.map(unb64)].map(readCert);
  const urls = [];
  for (const c of pool) {
    if (pool.some((x) => x !== c && equal(x.subject, c.issuer))) continue;
    let byRoot = false;
    for (const r of roots) {
      try {
        if (await verifySig(unb64(r.spki), HASH[c.sigAlg], c.sig, c.tbs)) byRoot = true;
      } catch {}
    }
    if (equal(c.subject, c.issuer) || byRoot) continue;
    const url = issuerUrl(c);
    if (url) urls.push(url);
  }
  return urls;
}

export { b64, unb64 };
