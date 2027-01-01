// Behavioural signals from the keystroke record. They describe how the text
// was produced; they are evidence, not a verdict.

const PAUSE = 2000; // a gap longer than this counts as a thinking pause
const IDLE = 5 * 60 * 1000; // gaps longer than this are not active writing time

export function signals(rep) {
  const ops = rep.ops;
  let typed = 0;
  let deleted = 0;
  let pauses = 0;
  let outOfOrder = 0;
  let pastes = 0;
  let active = 0;
  let longestPause = 0;
  const bursts = [];
  let burst = 0;
  for (let k = 0; k < ops.length; k++) {
    const op = ops[k];
    if (op.kind === 'typed' || op.kind === 'replace') typed += op.insLen;
    if (op.kind !== 'unobserved') deleted += op.del;
    if (op.kind === 'paste' || op.kind === 'drop') pastes++;
    const prev = ops[k - 1];
    if (prev && prev.session === op.session && op.kind !== 'unobserved') {
      const gap = op.t - prev.t;
      if (gap <= IDLE) active += gap;
      if (gap > PAUSE) {
        if (gap <= IDLE) {
          pauses++;
          longestPause = Math.max(longestPause, gap);
        }
        if (burst > 0) bursts.push(burst);
        burst = 0;
      }
      const expected = prev.pos + prev.insLen;
      const here = op.kind === 'delete' ? op.pos + op.del : op.pos;
      if (Math.abs(here - expected) > 1) outOfOrder++;
    }
    if (op.kind === 'typed') burst += op.insLen;
  }
  if (burst > 0) bursts.push(burst);
  bursts.sort((a, b) => a - b);
  const median = bursts.length ? bursts[Math.floor(bursts.length / 2)] : 0;
  return {
    typed,
    deleted,
    revisionRatio: typed ? deleted / typed : 0,
    pauses,
    longestPause,
    medianBurst: median,
    outOfOrder,
    pastes,
    activeMs: active,
    sessions: rep.sessions.length,
  };
}

// Word count after each edit, against active writing time with idle gaps
// squeezed out. Used for the timeline chart.
export function timeline(rep) {
  const pts = [];
  let clock = 0;
  let words = 0;
  let text = '';
  let prevT = null;
  const sessionStarts = [];
  let lastSession = -1;
  for (const op of rep.ops) {
    if (prevT !== null) clock += Math.min(op.t - prevT, op.session !== lastSession ? 0 : IDLE);
    if (op.session !== lastSession) {
      sessionStarts.push({ session: op.session, at: clock });
      lastSession = op.session;
    }
    prevT = op.t;
    text = text.slice(0, op.pos) + op.ins + text.slice(op.pos + op.del);
    words = (text.match(/\S+/g) || []).length;
    pts.push({ at: clock, words, t: op.t });
  }
  return { pts, sessionStarts, end: clock };
}

// Where on the active-time clock a wall-clock moment falls: never past the edit
// that follows it, as breaks between sessions take no time on this clock.
export function clockAt(tl, t) {
  const n = tl.pts.findIndex((p) => p.t > t);
  const before = tl.pts[n < 0 ? tl.pts.length - 1 : n - 1];
  if (!before) return 0;
  const at = before.at + Math.min(t - before.t, IDLE);
  return n < 0 ? at : Math.min(at, tl.pts[n].at);
}
