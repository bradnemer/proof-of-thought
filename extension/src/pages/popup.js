import { getSettings, setSettings } from '../store.js';
import { siteOf } from '../guard.js';
import { patternOf, allowed, allowedPatterns, writingSites } from '../sites.js';

const $ = (id) => document.getElementById(id);
const ask = (msg) => chrome.runtime.sendMessage(msg);
let tab = null;
let here = null;
let canRun = false; // already allowed on this tab's site

const AI_NAMES = [
  ['ChatGPT', ['chatgpt.com', 'chat.openai.com']],
  ['Claude', ['claude.ai']],
  ['Gemini', ['gemini.google.com']],
  ['Copilot', ['copilot.microsoft.com']],
  ['Perplexity', ['www.perplexity.ai', 'perplexity.ai']],
  ['DeepSeek', ['chat.deepseek.com']],
];

const reportUrl = (id) => chrome.runtime.getURL(`src/pages/report.html?id=${id}`);
const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

async function render() {
  const s = await ask({ type: 'status', tabId: tab.id, url: tab.url });
  here = s.here;
  canRun = await allowed(siteOf(tab.url));
  const onWeb = /^https?:/.test(tab.url || '');
  const recording = here?.recording;
  $('dot').classList.toggle('on', !!recording);
  $('state').textContent = recording ? 'Recording this page' : here ? 'Paused on this page' : 'Not recording this page';
  $('detail').textContent = recording
    ? 'Typing, deletions, pauses and pastes are being recorded on this computer. AI chat tabs ask before they are added.'
    : s.ai ? (s.ai.allowed ? 'This is an AI chat page. Its chats can be added to a document you are recording.' : 'This is an AI chat page. To add its chats to your documents, turn it on under AI chat sites.')
    : onWeb ? 'Click into the text you are writing, then press Start.' + (canRun ? '' : ' Chrome will ask to allow this site.') : 'Open the page you write on to record it.';
  const toggle = $('toggle');
  toggle.disabled = !onWeb;
  toggle.textContent = recording ? 'Stop recording' : here ? 'Resume recording' : 'Start recording';
  toggle.className = 'btn ' + (recording ? 'stop' : 'primary');
  toggle.hidden = !!s.ai && !here;
  $('report').hidden = !here;
  const docs = s.proofs.filter((p) => p.recording);
  $('ai').hidden = !s.ai?.allowed || !docs.length;
  if (s.ai?.allowed && docs.length) {
    $('aiDoc').replaceChildren(new Option('Don\u2019t record', ''), ...docs.map((p) => new Option(p.title || p.host || 'Untitled', p.id)));
    $('aiDoc').value = s.ai.proofId || '';
    $('aiNote').textContent = s.ai.state === 'paused'
      ? 'Paused: you haven\u2019t written for 30 minutes. Pick a document to start again.'
      : 'Pauses when you haven\u2019t written for 30 minutes.';
  }
  const list = $('list');
  list.replaceChildren();
  if (!s.proofs.length) {
    const li = document.createElement('li');
    li.className = 'muted';
    li.textContent = 'None yet';
    list.append(li);
  }
  for (const p of s.proofs) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = reportUrl(p.id);
    a.target = '_blank';
    a.textContent = (p.recording ? '\u25cf ' : '') + (p.title || p.host || 'Untitled');
    const when = document.createElement('span');
    when.className = 'muted';
    when.textContent = ago(p.updatedAt);
    li.append(a, when);
    list.append(li);
  }
  await renderSites();
}

async function renderSites() {
  const patterns = await allowedPatterns();
  const rows = await Promise.all(AI_NAMES.map(async ([name, hosts]) => {
    const origins = hosts.map((h) => patternOf(`https://${h}`));
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = await chrome.permissions.contains({ origins });
    box.addEventListener('change', async () => {
      // Nothing is awaited first: Chrome only asks straight after a click.
      await (box.checked ? chrome.permissions.request({ origins }) : chrome.permissions.remove({ origins })).catch(() => {});
      render();
    });
    const label = document.createElement('label');
    label.append(box, name);
    const li = document.createElement('li');
    li.append(label);
    return li;
  }));
  $('aiSites').replaceChildren(...rows);
  const sites = writingSites(patterns);
  $('sitesBox').hidden = !sites.length;
  $('sites').replaceChildren(...sites.map((p) => {
    const li = document.createElement('li');
    const name = p.replace(/^https?:\/\//, '').replace(/\/\*$/, '');
    const b = document.createElement('button');
    b.textContent = 'Remove';
    b.setAttribute('aria-label', `Remove ${name}`);
    b.addEventListener('click', async () => {
      await chrome.permissions.remove({ origins: [p] }).catch(() => {});
      render();
    });
    li.append(name === '*' ? 'Every site' : name, b);
    return li;
  }));
}

// Ask Chrome for this tab's site if needed, then start.
async function start() {
  if (!canRun) {
    const site = siteOf(tab.url);
    // Chrome's question can close this menu. This note lets the service worker
    // start the recording anyway once the writer says yes.
    chrome.storage.session.set({ pending: { tabId: tab.id, site, t: Date.now() } });
    const yes = await chrome.permissions.request({ origins: [patternOf(site)] });
    if (!yes) {
      chrome.storage.session.remove('pending');
      return { ok: false, reason: 'Chrome needs your permission to record on this site.' };
    }
  }
  return ask({ type: 'start', tabId: tab.id });
}

$('toggle').addEventListener('click', async () => {
  $('msg').hidden = true;
  const r = here?.recording ? await ask({ type: 'stop', proofId: here.id, tabId: tab.id }) : await start().catch((e) => ({ ok: false, reason: e.message }));
  if (r && !r.ok && r.reason) {
    $('msg').textContent = r.reason;
    $('msg').hidden = false;
  }
  render();
});
$('aiDoc').addEventListener('change', async (e) => {
  await ask({ type: 'aiSet', tabId: tab.id, proofId: e.target.value || null });
  render();
});
$('report').addEventListener('click', () => chrome.tabs.create({ url: reportUrl(here.id) }));
$('nano').addEventListener('change', (e) => setSettings({ nano: e.target.checked }));

(async () => {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const settings = await getSettings();
  $('nano').checked = settings.nano;
  await render();
  chrome.storage.onChanged.addListener((changes) => changes.proofs && render());
})();
