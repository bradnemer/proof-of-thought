// Storage layout in chrome.storage.local:
//   proofs              { [id]: meta }   one entry per recorded document
//   ev:<id>:<n>         events n*200 .. n*200+199 of a proof
//   settings            { nano, timestamps, bitcoin, tsaUrl, otsCalendars, explorers (last three for tests) }
//   deviceKey           { publicJwk, privateJwk }
// Only the service worker writes events, so the hash chain has one writer.

export const CHUNK = 200;

const local = () => chrome.storage.local;

export async function getProofs() {
  return (await local().get('proofs')).proofs || {};
}

export async function getMeta(id) {
  return (await getProofs())[id] || null;
}

export async function getEvents(id) {
  const meta = await getMeta(id);
  if (!meta) return [];
  const keys = [];
  for (let n = 0; n * CHUNK < meta.count; n++) keys.push(`ev:${id}:${n}`);
  if (!keys.length) return [];
  const got = await local().get(keys);
  return keys.flatMap((k) => got[k] || []);
}

export async function getSettings() {
  return { nano: true, timestamps: true, bitcoin: true, ...((await local().get('settings')).settings || {}) };
}

export async function setSettings(patch) {
  const s = { ...(await getSettings()), ...patch };
  await local().set({ settings: s });
  return s;
}
