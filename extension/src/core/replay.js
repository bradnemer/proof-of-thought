// Rebuilds the document from the event log and records, for every character
// of the final text, which edit operation put it there.

const INSERT_KINDS = new Set(['typed', 'paste', 'drop', 'replace', 'undo', 'other', 'unobserved']);

export function replay(events) {
  let text = '';
  let origin = []; // origin[k] = index into ops of the op that inserted char k
  const ops = [];
  const checks = [];
  const sessions = [];
  const errors = [];
  for (const ev of events) {
    if (ev.type === 'start') {
      sessions.push({ index: sessions.length, t: ev.t, url: ev.url, title: ev.title });
      continue;
    }
    if (ev.type === 'check') {
      checks.push({ t: ev.t, h: ev.hash, len: ev.len, textAt: text });
      continue;
    }
    if (ev.type !== 'edit') continue;
    const { pos, del } = ev;
    const ins = ev.ins || '';
    if (!(pos >= 0 && del >= 0 && pos + del <= text.length)) {
      errors.push({ i: ev.i, reason: 'Edit does not fit the document at this point' });
      continue;
    }
    const op = {
      n: ops.length,
      i: ev.i,
      t: ev.t,
      kind: INSERT_KINDS.has(ev.kind) || ev.kind === 'delete' ? ev.kind : 'other',
      pos,
      del,
      ins,
      insLen: ins.length,
      lenBefore: text.length,
      session: Math.max(0, sessions.length - 1),
      deleted: text.slice(pos, pos + del),
    };
    ops.push(op);
    text = text.slice(0, pos) + ins + text.slice(pos + del);
    origin = origin.slice(0, pos).concat(new Array(ins.length).fill(op.n), origin.slice(pos + del));
  }
  return { text, origin, ops, checks, sessions, errors };
}
