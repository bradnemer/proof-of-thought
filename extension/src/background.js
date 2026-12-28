// Service worker: the only writer of the event record. Every event is sealed
// into a hash chain here, in arrival order, through one serial queue.

import { seal, GENESIS } from './core/chain.js';
import { replay } from './core/replay.js';
import { summarizeWithHash, signProof, FORMAT } from './core/proof.js';
import { CHUNK, getProofs, getMeta, getEvents, getSettings } from './store.js';
import { buildRequest, tokenFromResponse, checkToken, missingIssuerUrls, b64 } from './core/tsa.js';
import { TIMESTAMP_SERVICES, TRUSTED_ROOTS } from './core/roots.js';
import * as ots from './core/ots.js';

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

async function buildProof(id, level, { video = false } = {}) {
  const meta = await getMeta(id);
  const events = await getEvents(id);
  const summary = await summarizeWithHash(events);
  if (video) {
    // The card page shows shares, not raw counts or signal details; leaving
    // them out keeps the QR code small enough to scan from a video.
    delete summary.counts;
    delete summary.signals;
  }
  const proof = {
    format: FORMAT,
    level,
    // A summary card names only the title; the full proof also names the site.
    // A video card says it came from a video, so checkers can point readers to
    // the video's publish date in place of a timestamp.
    doc: level === 'full' ? { title: meta.title, host: meta.host } : video ? { title: meta.title, via: 'video' } : { title: meta.title },
    summary,
    chain: { head: meta.head || GENESIS, count: meta.count },
    // Summary cards carry only the stamp of the final record, to keep links short.
    // Video cards carry none, so the card fits in a QR code.
    timestamps: video ? [] : (meta.stamps || []).filter((st) => level === 'full' || st.head === meta.head),
    createdAt: new Date().toISOString(),
  };
  const { privateKey, publicJwk } = await deviceKey();
  const signed = await signProof(proof, privateKey, publicJwk);
  // Bitcoin anchors prove themselves through proof of work, so they sit
  // outside the signature and can be added once they complete, hours later.
  // Cards carry the completed anchor of the final record; video cards none.
  const anchors = (meta.anchors || []).filter((a) => (level === 'full' ? true : a.block && a.head === meta.head));
  if (!video && anchors.length) signed.anchors = anchors.map(({ head, index, ots: o, block }) => (block ? { head, index, ots: o, block } : { head, index, ots: o }));
  if (level === 'full') signed.events = events;
  return signed;
}

// ---------- timestamps ----------
// Only a hash of the record goes to the timestamp service, once per writing
// session and at export. Nothing about the text can be read from it.

const stamping = new Map();

function stamp(id) {
  if (!stamping.has(id)) stamping.set(id, Promise.all([stampNow(id), anchorNow(id)]).then(([s]) => s).finally(() => stamping.delete(id)));
  return stamping.get(id);
}

// ---------- Bitcoin anchors (OpenTimestamps) ----------
// The record's hash, hidden behind a random nonce, goes to free public
// calendars, which put many hashes into one Bitcoin transaction. A few hours
// later the anchor is upgraded with the path to that block.

const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function updateAnchor(id, head, fn) {
  await serial(async () => {
    const m = await getMeta(id);
    if (!m) return;
    m.anchors = m.anchors || [];
    const k = m.anchors.findIndex((a) => a.head === head);
    fn(m, k);
    await saveMeta(m);
  });
}

async function anchorNow(id) {
  const settings = await getSettings();
  if (settings.bitcoin === false) return;
  const meta = await getMeta(id);
  if (!meta || !meta.count || (meta.anchors || []).some((a) => a.head === meta.head)) return;
  const head = meta.head;
  try {
    const bytes = await ots.stamp(head, { calendars: settings.otsCalendars || ots.CALENDARS });
    await updateAnchor(id, head, (m, k) => {
      if (k < 0) m.anchors.push({ head, index: meta.count, t: Date.now(), ots: b64(bytes) });
      delete m.anchorError;
    });
  } catch (e) {
    await updateAnchor(id, head, (m) => (m.anchorError = String(e?.message || e)));
  }
}

// Asks the calendars whether pending anchors have reached a block, then
// stores that block's header, so cards can be checked with no network.
async function upgradeAnchors(id, { force = false } = {}) {
  const settings = await getSettings();
  const meta = await getMeta(id);
  const explorers = settings.explorers || ots.EXPLORERS;
  for (const a of meta?.anchors || []) {
    if (a.block) continue;
    if (!force && Date.now() - (a.tried || a.t) < 20 * 60 * 1000) continue;
    try {
      const up = await ots.upgrade(unb64(a.ots));
      let block = null;
      if (up.complete) {
        const header = await ots.fetchHeader(up.height, { explorers });
        if (header) block = { height: up.height, header };
      }
      await updateAnchor(id, a.head, (m, k) => {
        if (k < 0) return;
        if (up.changed) m.anchors[k].ots = b64(up.bytes);
        if (block) m.anchors[k].block = block;
        m.anchors[k].tried = Date.now();
      });
    } catch {
      await updateAnchor(id, a.head, (m, k) => k >= 0 && (m.anchors[k].tried = Date.now()));
    }
  }
}

async function stampNow(id) {
  const settings = await getSettings();
  if (settings.timestamps === false) return null;
  const meta = await getMeta(id);
  if (!meta || !meta.count) return null;
  const done = (meta.stamps || []).find((st) => st.head === meta.head);
  if (done) return done;
  const head = meta.head;
  const index = meta.count;
  const services = settings.tsaUrl ? [{ name: 'Test service', url: settings.tsaUrl }] : TIMESTAMP_SERVICES;
  let error = 'No timestamp service answered';
  for (const svc of services) {
    try {
      const res = await fetch(svc.url, { method: 'POST', headers: { 'content-type': 'application/timestamp-query' }, body: buildRequest(head) });
      if (!res.ok) throw new Error(`${svc.name} answered ${res.status}`);
      const token = b64(tokenFromResponse(new Uint8Array(await res.arrayBuffer())));
      // Fetch issuer certificates the token leaves out, so the chain can be
      // checked offline later.
      const certs = [];
      const tried = new Set();
      for (let round = 0; round < 3; round++) {
        const urls = (await missingIssuerUrls(token, certs, TRUSTED_ROOTS)).filter((u) => !tried.has(u));
        if (!urls.length) break;
        for (const u of urls) {
          tried.add(u);
          try {
            const res = await fetch(u);
            if (res.ok) certs.push(b64(new Uint8Array(await res.arrayBuffer())));
          } catch {
            // Without it the stamp is kept, but checkers may not recognise the service.
          }
        }
      }
      const check = await checkToken(token, head, { roots: TRUSTED_ROOTS, extra: certs });
      if (!check.ok) throw new Error(check.reason);
      const entry = { head, index, t: Date.now(), service: check.service, token, certs };
      await serial(async () => {
        const m = await getMeta(id);
        if (!m) return;
        m.stamps = [...(m.stamps || []), entry];
        delete m.stampError;
        await saveMeta(m);
      });
      return entry;
    } catch (e) {
      error = String(e?.message || e);
    }
  }
  await serial(async () => {
    const m = await getMeta(id);
    if (!m) return;
    m.stampError = error;
    await saveMeta(m);
  });
  return null;
}

// A session that ends without Stop (tab closed, computer asleep) is stamped
// once it has been quiet for ten minutes.
chrome.alarms.create('stamp', { periodInMinutes: 5 });
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== 'stamp') return;
  for (const m of Object.values(await getProofs())) {
    const quiet = Date.now() - m.updatedAt > 10 * 60 * 1000;
    if (m.count && quiet && !(m.stamps || []).some((st) => st.head === m.head)) await stamp(m.id);
    if ((m.anchors || []).some((a) => !a.block)) await upgradeAnchors(m.id);
  }
});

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
    // A new session starts: stamp where the last one ended.
    stamp(msg.proofId);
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
    }).then((r) => {
      stamp(msg.proofId);
      return r;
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
    await stamp(msg.proofId);
    await upgradeAnchors(msg.proofId, { force: true });
    return { ok: true, proof: await buildProof(msg.proofId, msg.level === 'summary' || msg.video ? 'summary' : 'full', { video: !!msg.video }) };
  },
};

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const h = handlers[msg?.type];
  if (!h) return false;
  h(msg, sender).then(reply, (e) => reply({ ok: false, reason: String(e?.message || e) }));
  return true;
});
