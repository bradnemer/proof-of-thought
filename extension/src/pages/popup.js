import { getSettings, setSettings } from '../store.js';

const $ = (id) => document.getElementById(id);
const ask = (msg) => chrome.runtime.sendMessage(msg);
let tab = null;
let here = null;

const reportUrl = (id) => chrome.runtime.getURL(`src/pages/report.html?id=${id}`);
const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

async function render() {
  const s = await ask({ type: 'status', tabId: tab.id });
  here = s.here;
  const recording = here?.recording;
  $('dot').classList.toggle('on', !!recording);
  $('state').textContent = recording ? 'Recording this page' : here ? 'Paused on this page' : 'Not recording this page';
  $('detail').textContent = recording
    ? 'Typing, deletions, pauses and pastes are being recorded on this computer. AI chat tabs ask before they are added.'
    : s.ai ? 'This is an AI chat page. Its chats can be added to a document you are recording.'
    : /^https?:/.test(s.url || '') ? 'Click into the text you are writing, then press Start.' : 'Open the page you write on to record it.';
  const toggle = $('toggle');
  toggle.disabled = !/^https?:|^file:/.test(s.url || '');
  toggle.textContent = recording ? 'Stop recording' : here ? 'Resume recording' : 'Start recording';
  toggle.className = 'btn ' + (recording ? 'stop' : 'primary');
  toggle.hidden = !!s.ai && !here;
  $('report').hidden = !here;
  const docs = s.proofs.filter((p) => p.recording);
  $('ai').hidden = !s.ai || !docs.length;
  if (s.ai && docs.length) {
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
}

$('toggle').addEventListener('click', async () => {
  $('msg').hidden = true;
  const r = here?.recording ? await ask({ type: 'stop', proofId: here.id, tabId: tab.id }) : await ask({ type: 'start', tabId: tab.id });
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
  render();
})();
