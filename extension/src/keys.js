// The device key that signs proofs. The private half is a non-extractable
// CryptoKey in this extension's own IndexedDB: it can sign, but no code, ours
// included, can read it out. Content scripts cannot open this database.

const ALG = { name: 'ECDSA', namedCurve: 'P-256' };

function open() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('proof-of-thought', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('keys');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function run(mode, fn) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('keys', mode);
      const req = fn(tx.objectStore('keys'));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function load() {
  // Version 0.1 kept the key as plain JSON in extension storage. Move it, so
  // the writer's key stays the same, and delete the readable copy.
  const old = (await chrome.storage.local.get('deviceKey')).deviceKey;
  let entry = await run('readonly', (s) => s.get('device'));
  if (!entry) {
    if (old) {
      entry = { privateKey: await crypto.subtle.importKey('jwk', old.privateJwk, ALG, false, ['sign']), publicJwk: old.publicJwk };
    } else {
      const pair = await crypto.subtle.generateKey(ALG, false, ['sign', 'verify']);
      entry = { privateKey: pair.privateKey, publicJwk: await crypto.subtle.exportKey('jwk', pair.publicKey) };
    }
    await run('readwrite', (s) => s.put(entry, 'device'));
  }
  if (old) await chrome.storage.local.remove('deviceKey');
  return entry;
}

let loading = null;

// Returns { privateKey, publicJwk }. One load at a time, so two requests
// cannot make two keys.
export function deviceKey() {
  loading ||= load().catch((e) => {
    loading = null;
    throw e;
  });
  return loading;
}
