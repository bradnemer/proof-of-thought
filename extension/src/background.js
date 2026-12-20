// Service worker: the only writer of the event record. Every event is sealed
// into a hash chain here, in arrival order, through one serial queue.

import { seal, GENESIS } from './core/chain.js';
import { replay } from './core/replay.js';
import { summarizeWithHash, signProof, FORMAT } from './core/proof.js';
import { CHUNK, getProofs, getMeta, getEvents } from './store.js';

const local = () => chrome.storage.local;

let queue = Promise.resolve();
function serial(fn) {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
}

function newId() {
  const b = crypto.getRandomValues(new Uint8Array(8));
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export function docKey(url) {
  try {
    const u = new URL(url);
    return u.origin + u.pathname + u.search;
  } catch {
    return url;
  }
}

async function saveMeta(meta) {
  const proofs = await getProofs();
  proofs[meta.id] = meta;
  await local().set({ proofs });
}

async function append(id, events) {
  const meta = await getMeta(id);
  if (!meta || !events.length) return meta;
  const { events: sealed, head } = await seal(events, meta.head || GENESIS, meta.count);
  const byChunk = new Map();
  for (const ev of sealed) {
    const n = Math.floor(ev.i / CHUNK);
    if (!byChunk.has(n)) byChunk.set(n, []);
    byChunk.get(n).push(ev);
  }
  const keys = [...byChunk.keys()].map((n) => `ev:${id}:${n}`);
  const got = await local().get(keys);
  const put = {};
  for (const [n, list] of byChunk) {
    const k = `ev:${id}:${n}`;
    put[k] = (got[k] || []).concat(list);
  }
  await local().set(put);
  meta.count += sealed.length;
  meta.head = head;
  meta.updatedAt = Date.now();
  await saveMeta(meta);
  return meta;
}

async function findRecording(url) {
  const key = docKey(url);
  return Object.values(await getProofs()).find((m) => m.recording && m.docKey === key) || null;
}

async function deviceKey() {
  const got = (await local().get('deviceKey')).deviceKey;
  if (got) {
    const privateKey = await crypto.subtle.importKey('jwk', got.privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    return { privateKey, publicJwk: got.publicJwk };
  }
  // Prototype: the private key is stored as JWK. The product should keep a
  // non-extractable key in IndexedDB instead.
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  await local().set({ deviceKey: { publicJwk, privateJwk } });
  return { privateKey: pair.privateKey, publicJwk };
}

async function buildProof(id, level) {
  const meta = await getMeta(id);
  const events = await getEvents(id);
  const summary = await summarizeWithHash(events);
  const proof = {
    format: FORMAT,
    level,
    doc: { title: meta.title, host: meta.host },
    summary,
    chain: { head: meta.head || GENESIS, count: meta.count },
    createdAt: new Date().toISOString(),
  };
  const { privateKey, publicJwk } = await deviceKey();
  const signed = await signProof(proof, privateKey, publicJwk);
  if (level === 'full') signed.events = events;
  return signed;
}

async function tabSend(tabId, msg) {
  try {
    return await chrome.tabs.sendMessage(tabId, msg);
  } catch {
    return null;
  }
}

const handlers = {
  // Content script on page load: is this page being recorded?
  async hello(msg, sender) {
    const meta = await findRecording(sender.tab?.url || msg.url);
    if (!meta) return { proofId: null };
    const text = replay(await getEvents(meta.id)).text;
    return { proofId: meta.id, editorKey: meta.editorKey, lastText: text };
  },

  // Content script attached to the editor: mark a new writing session.
  async attach(msg, sender) {
    return serial(() => append(msg.proofId, [{ type: 'start', t: Date.now(), url: sender.tab?.url, title: sender.tab?.title }]).then(() => ({ ok: true })));
  },

  async events(msg) {
    return serial(() => append(msg.proofId, msg.events).then((m) => ({ ok: !!m, count: m?.count })));
  },

  // From an AI chat page: goes into every document being recorded.
  async ai(msg) {
    return serial(async () => {
      const recording = Object.values(await getProofs()).filter((m) => m.recording);
      for (const m of recording) await append(m.id, [msg.event]);
      return { ok: true, proofs: recording.length };
    });
  },

  async label(msg) {
    return serial(() => append(msg.proofId, [{ type: 'label', t: Date.now(), id: msg.chatId, label: msg.label }]).then(() => ({ ok: true })));
  },

  async status(msg) {
    const tab = await chrome.tabs.get(msg.tabId);
    const key = docKey(tab.url || '');
    const proofs = Object.values(await getProofs()).sort((a, b) => b.updatedAt - a.updatedAt);
    const here = proofs.find((m) => m.docKey === key) || null;
    return { url: tab.url, here, proofs };
  },

  async start(msg) {
    const tab = await chrome.tabs.get(msg.tabId);
    const existing = Object.values(await getProofs()).find((m) => m.docKey === docKey(tab.url || ''));
    const pick = await tabSend(msg.tabId, { type: 'pot-pick' });
    if (!pick) return { ok: false, reason: 'This page has not loaded the recorder. Reload the page, then press Start.' };
    if (!pick.ok) return { ok: false, reason: pick.reason };
    let meta = existing;
    if (!meta) {
      let host = '';
      try {
        host = new URL(tab.url).hostname;
      } catch {}
      meta = { id: newId(), docKey: docKey(tab.url), host, title: tab.title || host, createdAt: Date.now(), updatedAt: Date.now(), count: 0, head: GENESIS };
    }
    await serial(async () => {
      if (existing) meta = (await getMeta(existing.id)) || meta;
      meta.recording = true;
      meta.editorKey = pick.editorKey;
      await saveMeta(meta);
    });
    const lastText = replay(await getEvents(meta.id)).text;
    await tabSend(msg.tabId, { type: 'pot-start', proofId: meta.id, editorKey: pick.editorKey, lastText });
    return { ok: true, proofId: meta.id };
  },

  async stop(msg) {
    if (msg.tabId) await tabSend(msg.tabId, { type: 'pot-stop' });
    return serial(async () => {
      const meta = await getMeta(msg.proofId);
      if (!meta) return { ok: false };
      meta.recording = false;
      await saveMeta(meta);
      return { ok: true };
    });
  },

  async remove(msg) {
    return serial(async () => {
      const proofs = await getProofs();
      const meta = proofs[msg.proofId];
      if (!meta) return { ok: false };
      const keys = [];
      for (let n = 0; n * CHUNK < meta.count; n++) keys.push(`ev:${meta.id}:${n}`);
      await local().remove(keys);
      delete proofs[msg.proofId];
      await local().set({ proofs });
      return { ok: true };
    });
  },

  async sign(msg) {
    // Wait for queued writes so the proof covers every event received.
    await serial(() => null);
    return { ok: true, proof: await buildProof(msg.proofId, msg.level === 'summary' ? 'summary' : 'full') };
  },
};

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const h = handlers[msg?.type];
  if (!h) return false;
  h(msg, sender).then(reply, (e) => reply({ ok: false, reason: String(e?.message || e) }));
  return true;
});
