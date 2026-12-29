// Service worker: the only writer of the event record. Events are added in
// arrival order, through one serial queue.

import { replay } from './core/replay.js';
import { collectChats } from './core/classify.js';
import { LABELS } from './core/labels.js';
import { CHUNK, getProofs, getMeta, getEvents } from './store.js';
import { siteOf, fromExtension, pageSite, aiHost, cleanEdits, cleanAi } from './guard.js';
import { allowed, register, inject } from './sites.js';
import { tabState, currentDoc, withoutChat } from './ai.js';

const local = () => chrome.storage.local;

// Keep content scripts, which run inside web pages, out of the record.
chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
// Having this listener starts the worker, and so the line above, with Chrome.
chrome.runtime.onStartup.addListener(() => {});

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

function docKey(url) {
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

// Add events to a record. Returns its meta.
async function append(id, events) {
  const meta = await getMeta(id);
  if (!meta || !events.length) return meta;
  const byChunk = new Map();
  events.forEach((ev, k) => {
    const i = meta.count + k;
    const key = `ev:${id}:${Math.floor(i / CHUNK)}`;
    if (!byChunk.has(key)) byChunk.set(key, []);
    byChunk.get(key).push({ ...ev, i });
  });
  const got = await local().get([...byChunk.keys()]);
  await local().set(Object.fromEntries([...byChunk].map(([key, list]) => [key, (got[key] || []).concat(list)])));
  meta.count += events.length;
  meta.updatedAt = Date.now();
  if (events.some((e) => e.type === 'edit')) meta.editedAt = meta.updatedAt;
  await saveMeta(meta);
  return meta;
}

const chunkKeys = (meta) => Array.from({ length: Math.ceil(meta.count / CHUNK) }, (_, n) => `ev:${meta.id}:${n}`);

// Rewrite a record's events in place. `fn` returns the events to keep.
async function rewrite(meta, fn) {
  const got = await local().get(chunkKeys(meta));
  await local().set(Object.fromEntries(Object.entries(got).map(([key, list]) => [key, fn(list)])));
}

// Versions 0.1 and 0.2 signed proofs and recorded full page addresses. Remove
// the key, the signing data and the addresses.
async function upgrade() {
  if ((await local().get('layout')).layout >= 4) return;
  // Earlier versions ran on every site, and Chrome may carry that access over.
  // Hand it back; the writer now allows sites one by one.
  const { origins = [] } = await chrome.permissions.getAll();
  if (origins.length) await chrome.permissions.remove({ origins }).catch(() => {});
  const proofs = await getProofs();
  for (const meta of Object.values(proofs)) {
    for (const k of ['head', 'stamps', 'anchors']) delete meta[k];
    await rewrite(meta, (list) => list.map(({ h, url, ...ev }) => (ev.type === 'start' ? { ...ev, host: ev.host || meta.host } : ev)));
  }
  await local().set({ proofs });
  await local().remove('deviceKey');
  indexedDB.deleteDatabase('proof-of-thought');
  await local().set({ layout: 4 });
}
serial(upgrade);

// ---------- site access ----------

// Match the recorder to the allowed sites, and stop documents on others.
async function syncSites() {
  await register();
  const proofs = await getProofs();
  const stopped = [];
  for (const m of Object.values(proofs)) {
    if (m.recording && !(await allowed(siteOf(m.docKey)))) {
      m.recording = false;
      stopped.push(m.id);
    }
  }
  if (!stopped.length) return;
  await local().set({ proofs });
  await forget((e) => stopped.includes(e.proofId));
}
serial(syncSites);

chrome.permissions.onAdded.addListener(async ({ origins = [] }) => {
  if (!origins.length) return;
  await serial(syncSites);
  // AI chat tabs already open can ask straight away.
  for (const t of await chrome.tabs.query({ url: origins })) if (aiHost(siteOf(t.url))) await inject(t.id);
  // Chrome's question can close the menu before it hears the answer, so finish
  // what the writer asked for here.
  const { pending } = await chrome.storage.session.get('pending');
  if (!pending || Date.now() - pending.t > 120000 || !(await allowed(pending.site))) return;
  await chrome.storage.session.remove('pending');
  await extensionHandlers.start({ tabId: pending.tabId });
});

chrome.permissions.onRemoved.addListener(async ({ origins = [] }) => {
  if (!origins.length) return;
  await serial(syncSites);
  tellAiTabs();
});

async function findRecording(url) {
  const key = docKey(url);
  return Object.values(await getProofs()).find((m) => m.recording && m.docKey === key) || null;
}

// ---------- AI chat tabs ----------

const getAi = async () => (await chrome.storage.session.get('ai')).ai || {};

// Change the stored answers. Call inside serial().
async function editAi(fn) {
  const ai = await getAi();
  fn(ai);
  await chrome.storage.session.set({ ai });
}

const aiState = async (tabId, site) => (await allowed(site)) ? tabState((await getAi())[tabId], site, await getProofs(), Date.now()) : { state: 'none' };

async function choose(tabId, site, proofId) {
  await editAi((ai) => (ai[tabId] = { site, proofId, at: Date.now(), ids: [] }));
}

// Tell AI chat tabs to ask again what they should do. Goes to every tab, as
// tabs are not visible by address; only the recorder hears it.
async function tellAiTabs() {
  for (const t of await chrome.tabs.query({})) tabSend(t.id, { type: 'pot-ai' });
}

// Forget the answers that `match` picks out, and update the AI tabs.
async function forget(match) {
  await editAi((ai) => {
    for (const [tabId, entry] of Object.entries(ai)) if (match(entry, +tabId)) delete ai[tabId];
  });
  tellAiTabs();
}

chrome.tabs.onRemoved.addListener((tabId) => serial(() => editAi((ai) => delete ai[tabId])));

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

  // An AI chat page asks whether to record, offer to, or stay quiet. It is not
  // told which documents exist.
  async aiState(msg, sender, site) {
    if (!aiHost(site)) return { state: 'none' };
    const { state, left } = await serial(() => aiState(sender.tab.id, site));
    return { state, left };
  },

  // The writer answered on the AI chat page. Yes means the document they last
  // wrote in; the extension menu can pick another.
  async aiChoose(msg, sender, site) {
    if (!aiHost(site)) return { ok: false };
    return serial(async () => {
      const doc = msg.on === true ? currentDoc(await getProofs()) : null;
      if (msg.on === true && !doc) return { ok: false };
      await choose(sender.tab.id, site, doc && doc.id);
      return { ok: true };
    });
  },

  // From an AI chat page: goes into the document the writer chose for the tab.
  async ai(msg, sender, site) {
    const host = aiHost(site);
    const event = host && cleanAi(msg.event, host);
    if (!event) return { ok: false };
    return serial(async () => {
      const s = await aiState(sender.tab.id, site);
      if (s.state !== 'on') return { ok: false };
      if (event.type === 'ai_prompt') await editAi((ai) => ai[sender.tab.id].ids.push(event.id));
      // A reply belongs to a prompt recorded from the same tab, under the same answer.
      if (event.type === 'ai_reply' && !(await getAi())[sender.tab.id].ids.includes(event.id)) return { ok: false };
      await append(s.proofId, [event]);
      return { ok: true };
    });
  },
};

const starting = new Map(); // tab id -> the start under way

async function startRecording(msg) {
  const tab = await chrome.tabs.get(msg.tabId);
  if (!(await allowed(siteOf(tab.url || '')))) return { ok: false, reason: 'Allow Proof of Thought on this site to record here.' };
  await inject(msg.tabId);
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
    meta = { id: newId(), docKey: docKey(tab.url), host, title: tab.title || host, createdAt: Date.now(), updatedAt: Date.now(), count: 0 };
  }
  await serial(async () => {
    if (existing) meta = (await getMeta(existing.id)) || meta;
    meta.recording = true;
    meta.editorKey = pick.editorKey;
    meta.editedAt = Date.now();
    await saveMeta(meta);
    // A no was about the documents recorded then, so ask again.
    await forget((e) => e.proofId === null);
  });
  const lastText = replay(await getEvents(meta.id)).text;
  await tabSend(msg.tabId, { type: 'pot-start', proofId: meta.id, editorKey: pick.editorKey, lastText });
  return { ok: true, proofId: meta.id };
}

// From the extension's own pages: menu, report and video.
const extensionHandlers = {
  // `by: 'model'` marks a purpose picked by the on-device model.
  async label(msg) {
    if (!Object.hasOwn(LABELS, msg.label)) return { ok: false };
    const event = { type: 'label', t: Date.now(), id: String(msg.chatId), label: msg.label, by: msg.by === 'model' ? 'model' : 'writer' };
    return serial(() => append(msg.proofId, [event]).then(() => ({ ok: true })));
  },

  // Delete one AI chat for good. Only the fact that one was removed is kept.
  async removeChat(msg) {
    return serial(async () => {
      const meta = await getMeta(msg.proofId);
      if (!meta) return { ok: false };
      const { chats, copies } = collectChats(await getEvents(meta.id));
      if (!chats.some((c) => c.id === msg.chatId)) return { ok: false };
      await rewrite(meta, (list) => withoutChat(list, msg.chatId, copies));
      await append(meta.id, [{ type: 'chat_removed', t: Date.now() }]);
      return { ok: true };
    });
  },

  async status(msg) {
    // The menu knows the tab's address; it is not visible here until allowed.
    const url = String(msg.url || '');
    const key = docKey(url);
    const proofs = Object.values(await getProofs()).sort((a, b) => b.updatedAt - a.updatedAt);
    const here = proofs.find((m) => m.docKey === key) || null;
    const site = siteOf(url);
    const ai = aiHost(site) ? { ...(await serial(() => aiState(msg.tabId, site))), allowed: await allowed(site) } : null;
    return { here, proofs, ai };
  },

  // The writer picked a document, or none, for an AI chat tab in the menu.
  async aiSet(msg) {
    const site = siteOf((await chrome.tabs.get(msg.tabId)).url || '');
    if (!aiHost(site)) return { ok: false };
    return serial(async () => {
      if (msg.proofId && !(await getMeta(msg.proofId))?.recording) return { ok: false };
      await choose(msg.tabId, site, msg.proofId || null);
      tabSend(msg.tabId, { type: 'pot-ai' });
      return { ok: true };
    });
  },

  // Both the menu and the permission listener above may ask for the same start.
  start(msg) {
    if (!starting.has(msg.tabId)) {
      starting.set(msg.tabId, startRecording(msg).finally(() => setTimeout(() => starting.delete(msg.tabId), 1500)));
    }
    return starting.get(msg.tabId);
  },

  async stop(msg) {
    if (msg.tabId) await tabSend(msg.tabId, { type: 'pot-stop' });
    return serial(async () => {
      const meta = await getMeta(msg.proofId);
      if (!meta) return { ok: false };
      meta.recording = false;
      await saveMeta(meta);
      await forget((e) => e.proofId === meta.id);
      return { ok: true };
    });
  },

  async remove(msg) {
    return serial(async () => {
      const proofs = await getProofs();
      const meta = proofs[msg.proofId];
      if (!meta) return { ok: false };
      await local().remove(chunkKeys(meta));
      delete proofs[msg.proofId];
      await local().set({ proofs });
      await forget((e) => e.proofId === meta.id);
      return { ok: true };
    });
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
