// Hash chain over the event log. Each event's `h` is
// SHA-256(previous h + "\n" + canonical JSON of the event without `h`).
// Changing, removing or reordering any event changes every later hash.

export const GENESIS = '0'.repeat(64);

export function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
}

export async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function withoutHash(event) {
  const { h, ...rest } = event;
  return rest;
}

export async function link(prev, event) {
  return sha256Hex(prev + '\n' + canonical(withoutHash(event)));
}

// Adds `i` and `h` to each event, continuing from `prev` (the last hash).
export async function seal(events, prev = GENESIS, startIndex = 0) {
  const out = [];
  let head = prev;
  for (let k = 0; k < events.length; k++) {
    const ev = { ...withoutHash(events[k]), i: startIndex + k };
    ev.h = await link(head, ev);
    head = ev.h;
    out.push(ev);
  }
  return { events: out, head };
}

export async function verifyChain(events) {
  let head = GENESIS;
  for (let k = 0; k < events.length; k++) {
    const ev = events[k];
    if (ev.i !== k) return { ok: false, badIndex: k, reason: 'Event out of order or missing', head };
    const want = await link(head, ev);
    if (want !== ev.h) return { ok: false, badIndex: k, reason: 'Event changed after it was recorded', head };
    head = ev.h;
  }
  return { ok: true, head, count: events.length };
}
