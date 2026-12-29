// Which AI chat tabs may be recorded, and into which document. Nothing on an AI
// site is recorded until the writer says so for that tab. The answer is
// forgotten when the tab or Chrome closes, or when the document's recording
// stops, and it lapses when the writer stops writing for a while.

export const PAUSE_AFTER = 30 * 60 * 1000;

const lastWrote = (m) => m.editedAt || m.updatedAt || 0;

// entry: the stored answer for the tab, or undefined. Returns
//   none    no document is being recorded, so there is nothing to ask
//   ask     not answered yet
//   off     the writer said no
//   paused  was on, but the writer has not written for a while
//   on      recording into `proofId`, for another `left` milliseconds
export function tabState(entry, site, proofs, now) {
  if (!Object.values(proofs).some((m) => m.recording)) return { state: 'none' };
  if (!entry || entry.site !== site) return { state: 'ask' };
  if (entry.proofId === null) return { state: 'off' };
  const meta = proofs[entry.proofId];
  if (!meta?.recording) return { state: 'ask' };
  const left = Math.max(entry.at, lastWrote(meta)) + PAUSE_AFTER - now;
  return left > 0 ? { state: 'on', proofId: meta.id, left } : { state: 'paused' };
}

// The document the writer most recently wrote in.
export function currentDoc(proofs) {
  return Object.values(proofs).filter((m) => m.recording).sort((a, b) => lastWrote(b) - lastWrote(a))[0] || null;
}

// The events left once a chat is taken out: its prompt, reply, labels and
// anything copied from it.
export function withoutChat(events, chatId, copies) {
  const own = copies.filter((c) => c.chatId === chatId);
  return events.filter((e) => {
    if (e.type === 'ai_prompt' || e.type === 'ai_reply' || e.type === 'label') return e.id !== chatId;
    if (e.type === 'ai_copy') return !own.some((c) => c.t === e.t && c.text === e.text);
    return true;
  });
}
