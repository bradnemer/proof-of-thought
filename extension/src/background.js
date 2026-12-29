// Service worker: the only writer of the event record. Every event is sealed
// into a hash chain here, in arrival order, through one serial queue.

import { seal, GENESIS } from './core/chain.js';
import { replay } from './core/replay.js';
import { summarizeWithHash, signProof, FORMAT } from './core/proof.js';
import { CHUNK, getProofs, getMeta, getEvents } from './store.js';
import { deviceKey } from './keys.js';
import { siteOf, fromExtension, pageSite, aiHost, cleanEdits, cleanAi } from './guard.js';

const local = () => chrome.storage.local;

// Keep content scripts, which run inside web pages, out of the record.
chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
// Having this listener starts the worker, and so the line above, with Chrome.
chrome.runtime.onStartup.addListener(() => {});
// Move a key left by version 0.1 out of readable storage straight away.
deviceKey().catch(() => {});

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
    // the video's publish date, which the writer cannot change.
    doc: level === 'full' ? { title: meta.title, host: meta.host } : video ? { title: meta.title, via: 'video' } : { title: meta.title },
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

// A page may add only to a record made on its own site, and only while that
// record is on. The site is compared, not the full address, because editors
// often change their address while you write.
async function ownRecord(proofId, site) {
  const meta = await getMeta(proofId);
  return meta?.recording && siteOf(meta.docKey) === site ? meta : null;
}

// From content scripts. `site` is the page's origin, as the browser reports it.
const pageHandlers = {
  // On page load: is this page being recorded?
  async hello(msg, sender) {
    const meta = await findRecording(sender.tab.url);
    if (!meta) return { proofId: null };
    const text = replay(await getEvents(meta.id)).text;
    return { proofId: meta.id, editorKey: meta.editorKey, lastText: text };
  },

  // Attached to the editor: mark a new writing session. Only the site's name
  // is kept; full addresses can hold private ids and tokens.
  async attach(msg, sender, site) {
    return serial(async () => {
      if (!(await ownRecord(msg.proofId, site))) return { ok: false };
      await append(msg.proofId, [{ type: 'start', t: Date.now(), host: new URL(sender.tab.url).hostname, title: sender.tab.title }]);
      return { ok: true };
    });
  },

  async events(msg, sender, site) {
    return serial(async () => {
      if (!(await ownRecord(msg.proofId, site))) return { ok: false };
      const m = await append(msg.proofId, cleanEdits(msg.events));
      return { ok: true, count: m.count };
    });
  },

  // From an AI chat page: goes into every document being recorded.
  async ai(msg, sender, site) {
    const host = aiHost(site);
    const event = host && cleanAi(msg.event, host);
    if (!event) return { ok: false };
    return serial(async () => {
      const recording = Object.values(await getProofs()).filter((m) => m.recording);
      for (const m of recording) await append(m.id, [event]);
      return { ok: true, proofs: recording.length };
    });
  },
};

// From the extension's own pages: menu, report and video.
const extensionHandlers = {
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
    return { ok: true, proof: await buildProof(msg.proofId, msg.level === 'summary' || msg.video ? 'summary' : 'full', { video: !!msg.video }) };
  },
};

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const id = chrome.runtime.id;
  let h = null;
  let site = null;
  if (fromExtension(sender, id)) {
    if (Object.hasOwn(extensionHandlers, msg?.type)) h = extensionHandlers[msg.type];
  } else {
    site = pageSite(sender, id);
    if (site && Object.hasOwn(pageHandlers, msg?.type)) h = pageHandlers[msg.type];
  }
  if (!h) return false;
  h(msg, sender, site).then(reply, (e) => reply({ ok: false, reason: String(e?.message || e) }));
  return true;
});
