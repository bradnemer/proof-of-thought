// The figures shown in the report and the video.

import { replay } from './replay.js';
import { classify, CATEGORIES } from './classify.js';
import { signals } from './signals.js';

export function summarize(events) {
  const rep = replay(events);
  const cls = classify(rep, events);
  const sig = signals(rep);
  const shares = {};
  let sum = 0;
  for (const c of CATEGORIES) {
    shares[c] = cls.total ? Math.round((cls.counts[c] / cls.total) * 100) : 0;
    sum += shares[c];
  }
  if (cls.total && sum !== 100) {
    // Put rounding drift on the largest category so shares add up to 100.
    const top = CATEGORIES.reduce((a, b) => (cls.counts[a] >= cls.counts[b] ? a : b));
    shares[top] += 100 - sum;
  }
  const observed = cls.total ? Math.round(((cls.total - cls.counts.u) / cls.total) * 100) : 100;
  return {
    words: (rep.text.match(/\S+/g) || []).length,
    characters: cls.total,
    counts: cls.counts,
    shares,
    observed,
    sessions: rep.sessions.length,
    activeMinutes: Math.round(sig.activeMs / 60000),
    aiInteractions: cls.chats.length,
    removedChats: cls.removed,
    signals: {
      revisionRatio: Math.round(sig.revisionRatio * 100) / 100,
      pauses: sig.pauses,
      medianBurst: sig.medianBurst,
      outOfOrder: sig.outOfOrder,
      pastes: sig.pastes,
    },
  };
}
