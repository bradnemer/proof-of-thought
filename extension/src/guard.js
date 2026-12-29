// Who may ask the service worker for what. Content scripts run inside web
// pages, so their messages are not trusted: a page that broke out of its
// sandbox could send any of them.

export const AI_SITES = ['chatgpt.com', 'chat.openai.com', 'claude.ai', 'gemini.google.com', 'copilot.microsoft.com', 'www.perplexity.ai', 'perplexity.ai', 'chat.deepseek.com'];

// Local files have no origin of their own and are treated as one site.
export function siteOf(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'file:' ? 'file:' : u.origin;
  } catch {
    return null;
  }
}

// Extension pages (menu, report, video). The report and the video open in
// tabs, so having a tab does not make a sender a web page; its origin does.
export function fromExtension(sender, id) {
  return sender?.id === id && sender.origin === `chrome-extension://${id}`;
}

// The site a content script speaks for, or null. The browser fills in the
// sender's origin, not the page.
export function pageSite(sender, id) {
  if (sender?.id !== id || !sender.tab || sender.frameId !== 0) return null;
  const site = !sender.origin || sender.origin === 'null' || sender.origin.startsWith('file:') ? siteOf(sender.url) : siteOf(sender.origin);
  return site && /^(https?|file):/.test(site) ? site : null;
}

export function aiHost(site) {
  const host = site?.startsWith('https://') ? site.slice(8) : '';
  return AI_SITES.includes(host) ? host : null;
}

const num = (v) => typeof v === 'number' && Number.isFinite(v);
const str = (v) => typeof v === 'string';

// Keep only the known fields of the event kinds each kind of page may record.
export function cleanEdits(events) {
  if (!Array.isArray(events)) return [];
  return events.flatMap((e) => {
    if (e?.type === 'edit' && num(e.t) && num(e.pos) && num(e.del) && str(e.ins) && str(e.kind)) return [{ type: 'edit', t: e.t, pos: e.pos, del: e.del, ins: e.ins, kind: e.kind }];
    if (e?.type === 'check' && num(e.t) && str(e.hash) && num(e.len)) return [{ type: 'check', t: e.t, hash: e.hash, len: e.len }];
    return [];
  });
}

export function cleanAi(e, host) {
  if (!e || !num(e.t) || !str(e.text)) return null;
  if (e.type === 'ai_prompt' && str(e.id)) return { type: 'ai_prompt', t: e.t, id: e.id, site: host, text: e.text };
  if (e.type === 'ai_reply' && str(e.id)) return { type: 'ai_reply', t: e.t, id: e.id, text: e.text };
  if (e.type === 'ai_copy') return { type: 'ai_copy', t: e.t, site: host, text: e.text };
  return null;
}
