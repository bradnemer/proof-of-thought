// Draws the replay video on a canvas and records it in the browser.
// Nothing is uploaded: the writer downloads the file and posts it themselves.

import { getMeta, getEvents } from '../store.js';
import { replay } from '../core/replay.js';
import { classify, CATEGORIES } from '../core/classify.js';
import { timeline, clockAt, signals } from '../core/signals.js';
import { summarizeWithHash } from '../core/proof.js';
import { LABELS } from '../core/labels.js';
import { encodeCardForQr } from '../core/link.js';
import { prepare, opsAt, Player, wrap } from '../core/film.js';
import qrcode from '../vendor/qrcode.js';

const W = 1920;
const H = 1080;
const FPS = 30;
const INTRO = 3;
const OUTRO = 10;

const NAMES = { h: 'Human written', s: 'AI spell-checked', f: 'AI fact-checked', r: 'AI reviewed', i: 'AI-inspired', g: 'AI-generated', p: 'Pasted from elsewhere', u: 'Unobserved' };
const COLOR = { h: '#2f55d4', s: '#7c9cf5', f: '#137f91', r: '#e9a92a', i: '#f0702f', g: '#e0115f', p: '#8a93a8', u: '#c9ced9' };
const LABEL_CAT = { spelling: 's', fact: 'f', review: 'r', ideas: 'i', drafting: 'g' };
const NAVY = '#0b1f4b';
const INK = '#0f1730';
const SOFT = '#4a5576';
const SANS = 'system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
const MONO = 'ui-monospace, "DejaVu Sans Mono", Menlo, Consolas, monospace';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const id = params.get('id');
const canvas = $('canvas');
const ctx = canvas.getContext('2d');
canvas.width = W;
canvas.height = H;

let film;
let player;
let meta;
let summary;
let sig;
let card = null; // { link, qr }
let body = 30; // seconds of replay between intro and outro

const mmss = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;

async function load() {
  meta = await getMeta(id);
  if (!meta) {
    $('status').textContent = 'No record found.';
    return;
  }
  const events = await getEvents(id);
  const rep = replay(events);
  const cls = classify(rep, events);
  const tl = timeline(rep);
  film = prepare(rep, cls, tl, clockAt);
  player = new Player(film);
  summary = await summarizeWithHash(events);
  sig = signals(rep);
  const auto = Math.round(Math.min(90, Math.max(15, (sig.activeMs / 60000) * 3)));
  body = params.get('seconds') ? Math.max(2, +params.get('seconds')) : auto;
  $('title').textContent = meta.title || 'Untitled';
  $('length').textContent = `About ${Math.round(INTRO + body + OUTRO)} seconds long: ${mmss(sig.activeMs)} of active writing, sped up.`;
  $('make').disabled = false;
  draw(0);
}

// ---------- drawing ----------

function text(str, x, y, { size = 32, weight = 400, color = INK, font = SANS, align = 'left' } = {}) {
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(str, x, y);
}

function fit(str, max, size, weight = 700) {
  ctx.font = `${weight} ${size}px ${SANS}`;
  if (ctx.measureText(str).width <= max) return str;
  while (str.length > 1 && ctx.measureText(str + '\u2026').width > max) str = str.slice(0, -1);
  return str + '\u2026';
}

function roundRect(x, y, w, h, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}

function bar(x, y, w, h, counts, total) {
  roundRect(x, y, w, h, h / 3, '#1c2f66');
  if (!total) return;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, h / 3);
  ctx.clip();
  let at = x;
  for (const c of CATEGORIES) {
    const part = (counts[c] / total) * w;
    if (!part) continue;
    ctx.fillStyle = COLOR[c];
    ctx.fillRect(at, y, part + 0.5, h);
    at += part;
  }
  ctx.restore();
}

function header(sub) {
  ctx.fillStyle = NAVY;
  ctx.fillRect(0, 0, W, 150);
  text('PROOF OF THOUGHT \u00b7 ' + sub, 80, 62, { size: 22, weight: 600, color: '#b9c5ea' });
  text(fit(meta.title || 'Untitled', 1150, 44), 80, 118, { size: 44, weight: 700, color: '#fff' });
}

function drawIntro(t) {
  ctx.fillStyle = NAVY;
  ctx.fillRect(0, 0, W, H);
  const a = Math.min(1, t / 0.6);
  ctx.globalAlpha = a;
  text('PROOF OF THOUGHT', W / 2, 380, { size: 28, weight: 600, color: '#b9c5ea', align: 'center' });
  text(fit(meta.title || 'Untitled', 1600, 76), W / 2, 490, { size: 76, weight: 700, color: '#fff', align: 'center' });
  text('A replay of how this text was written, rebuilt from the writer\u2019s keystroke record.', W / 2, 570, { size: 32, color: '#dfe5fb', align: 'center' });
  const first = film.ops[0]?.t;
  const when = first ? new Date(first).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  text(`${summary.words} words \u00b7 ${summary.sessions} session${summary.sessions === 1 ? '' : 's'} \u00b7 ${mmss(sig.activeMs)} active writing${when ? ' \u00b7 started ' + when : ''}`, W / 2, 640, { size: 28, color: '#b9c5ea', align: 'center' });
  ctx.globalAlpha = 1;
}

function drawReplay(progress) {
  const count = opsAt(film, progress);
  player.seek(count);
  ctx.fillStyle = '#f3f5fb';
  ctx.fillRect(0, 0, W, H);
  header('REPLAY');

  // Clock and words, top right.
  const clock = film.end >= 2000 ? progress * film.end : (count / Math.max(1, film.ops.length)) * film.end;
  const words = (player.text.match(/\S+/g) || []).length;
  text(mmss(clock), W - 80, 82, { size: 48, weight: 700, color: '#fff', align: 'right', font: MONO });
  text(`active writing \u00b7 ${words} words`, W - 80, 120, { size: 22, color: '#b9c5ea', align: 'right' });

  // The page.
  const px = 80;
  const py = 190;
  const pw = 1300;
  const ph = 800;
  roundRect(px, py, pw, ph, 18, '#ffffff');
  const size = 28;
  ctx.font = `400 ${size}px ${MONO}`;
  const cw = ctx.measureText('M').width;
  const lh = 44;
  const cols = Math.floor((pw - 80) / cw);
  const rows = Math.floor((ph - 60) / lh);
  const lines = wrap(player.text, cols);
  let caretLine = lines.findIndex(([a, b]) => player.caret >= a && player.caret <= b);
  if (caretLine < 0) caretLine = lines.length - 1;
  const first = Math.max(0, Math.min(caretLine - rows + 3, lines.length - rows));
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.font = `400 ${size}px ${MONO}`;
  for (let r = 0; r < rows && first + r < lines.length; r++) {
    const [a, b] = lines[first + r];
    const y = py + 40 + r * lh + size;
    let k = a;
    while (k < b) {
      const c = player.cats[k];
      let e = k + 1;
      while (e < b && player.cats[e] === c) e++;
      const x = px + 40 + (k - a) * cw;
      const w = (e - k) * cw;
      if (c !== 'h') {
        ctx.fillStyle = COLOR[c] + '2e';
        ctx.fillRect(x, y - size + 2, w, size + 10);
        ctx.fillStyle = COLOR[c];
        ctx.fillRect(x, y + 9, w, 3);
      }
      ctx.fillStyle = INK;
      ctx.fillText(player.text.slice(k, e).replace(/\n/g, ' '), x, y);
      k = e;
    }
    if (first + r === caretLine && Math.floor(performance.now() / 500) % 2 === 0) {
      ctx.fillStyle = '#e0115f';
      ctx.fillRect(px + 40 + (player.caret - a) * cw, y - size + 2, 3, size + 8);
    }
  }
  if (!player.text) text('Nothing written yet\u2026', px + 40, py + 80, { size: 28, color: SOFT });

  // Right rail: live breakdown and AI chats.
  const rx = 1440;
  const rw = 400;
  const { counts, total } = player.shares();
  text('Origin of the text so far', rx, 220, { size: 24, weight: 700 });
  bar(rx, 240, rw, 22, counts, total);
  let y = 300;
  for (const c of CATEGORIES) {
    if (!counts[c]) continue;
    roundRect(rx, y - 16, 16, 16, 4, COLOR[c]);
    text(NAMES[c], rx + 28, y, { size: 22 });
    text(`${Math.round((counts[c] / total) * 100)}%`, rx + rw, y, { size: 22, weight: 700, align: 'right' });
    y += 36;
  }
  y = Math.max(y + 30, 560);
  text('AI chats', rx, y, { size: 24, weight: 700 });
  y += 14;
  const seen = film.chats.filter((c) => c.n <= count);
  if (!seen.length) text('None yet', rx, y + 32, { size: 22, color: SOFT });
  for (const [k, c] of seen.slice(-8).entries()) {
    const latest = c === seen[seen.length - 1] && count - c.n < 25;
    roundRect(rx, y + 12 + k * 44, rw, 36, 8, latest ? '#ffe4ee' : '#ffffff');
    roundRect(rx + 12, y + 24 + k * 44, 12, 12, 6, COLOR[LABEL_CAT[c.label]] || COLOR.i);
    text(`${mmss(c.at)}  ${LABELS[c.label] || 'AI chat'}`, rx + 36, y + 37 + k * 44, { size: 20 });
  }
  text('Only that a chat happened, and what it was for, is shown.', rx, 980, { size: 17, color: SOFT });

  // Progress along the bottom, with chat markers.
  roundRect(80, 1020, W - 160, 10, 5, '#dde3f0');
  roundRect(80, 1020, (W - 160) * progress, 10, 5, '#2f55d4');
  for (const c of film.chats) {
    const x = 80 + (W - 160) * (film.end >= 2000 ? c.at / film.end : c.n / Math.max(1, film.ops.length));
    roundRect(x - 7, 1018, 14, 14, 7, COLOR[LABEL_CAT[c.label]] || COLOR.i);
  }
}

function drawOutro(t) {
  ctx.fillStyle = NAVY;
  ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = Math.min(1, t / 0.6);
  const lw = 800;
  text('PROOF OF THOUGHT', 80, 130, { size: 24, weight: 600, color: '#b9c5ea' });
  text(fit(meta.title || 'Untitled', lw, 56), 80, 200, { size: 56, weight: 700, color: '#fff' });
  bar(80, 240, lw, 28, summary.counts, summary.characters);
  let y = 326;
  for (const c of CATEGORIES) {
    if (!summary.shares[c]) continue;
    roundRect(80, y - 22, 22, 22, 5, COLOR[c]);
    text(NAMES[c], 120, y, { size: 32, color: '#fff' });
    text(`${summary.shares[c]}%`, 80 + lw, y, { size: 34, weight: 700, color: '#fff', align: 'right' });
    y += 52;
  }
  y += 24;
  text(`${summary.words} words \u00b7 ${summary.sessions} session${summary.sessions === 1 ? '' : 's'} \u00b7 ${summary.aiInteractions} AI chat${summary.aiInteractions === 1 ? '' : 's'}`, 80, y, { size: 26, color: '#b9c5ea' });
  text(`${summary.observed}% observed while written`, 80, y + 38, { size: 26, color: '#b9c5ea' });
  if (card) {
    text('Scan the code to check the signed summary.', 80, 900, { size: 28, weight: 700, color: '#fff' });
    text('It opens in your browser. Nothing is sent anywhere.', 80, 940, { size: 22, color: '#b9c5ea' });
  }
  text(`Record ${meta.head.slice(0, 16)}\u2026  Text ${summary.textHash.slice(0, 16)}\u2026`, 80, 1010, { size: 20, color: '#8fa0cf', font: MONO });
  if (card) {
    // As large as the frame allows, with a white quiet zone around it.
    const n = card.qr.getModuleCount();
    const cell = Math.floor(860 / (n + 8));
    const size = cell * (n + 8);
    const qx = W - 80 - size;
    const qy = (H - size) / 2;
    roundRect(qx, qy, size, size, 12, '#ffffff');
    ctx.fillStyle = '#000';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (card.qr.isDark(r, c)) ctx.fillRect(qx + (c + 4) * cell, qy + (r + 4) * cell, cell, cell);
  }
  ctx.globalAlpha = 1;
}

// Draws the frame at time t (seconds) of the video.
function draw(t) {
  if (t < INTRO) drawIntro(t);
  else if (t < INTRO + body) drawReplay(Math.min(1, (t - INTRO) / (body * 0.97)));
  else drawOutro(t - INTRO - body);
}

// ---------- recording ----------

function pickType() {
  for (const t of ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) {
    if (MediaRecorder.isTypeSupported(t)) return t;
  }
  return '';
}

async function makeCard() {
  const r = await chrome.runtime.sendMessage({ type: 'sign', proofId: id, video: true });
  if (!r?.ok) throw new Error(r?.reason || 'signing failed');
  const { link, prefix, payload } = await encodeCardForQr(r.proof);
  const qr = qrcode(0, 'M');
  qr.addData(prefix, 'Byte');
  qr.addData(payload, 'Alphanumeric');
  qr.make();
  return { link, qr, proof: r.proof };
}

async function make() {
  $('make').disabled = true;
  $('status').textContent = 'Signing the summary\u2026';
  card = await makeCard();
  const type = pickType();
  const stream = canvas.captureStream(FPS);
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8_000_000 });
  const parts = [];
  rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
  const stopped = new Promise((resolve) => (rec.onstop = resolve));
  const total = INTRO + body + OUTRO;
  player.reset();
  rec.start(1000);
  const t0 = performance.now();
  await new Promise((resolve) => {
    const tick = () => {
      const t = (performance.now() - t0) / 1000;
      draw(Math.min(t, total));
      $('status').textContent = `Recording\u2026 ${Math.min(100, Math.round((t / total) * 100))}%`;
      if (t >= total) return resolve();
      requestAnimationFrame(tick);
    };
    tick();
  });
  rec.stop();
  await stopped;
  const blob = new Blob(parts, { type: type.split(';')[0] || 'video/webm' });
  const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
  const url = URL.createObjectURL(blob);
  $('preview').src = url;
  const a = $('download');
  a.href = url;
  a.download = `proof-of-thought-${(meta.title || 'replay').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'replay'}.${ext}`;
  a.dataset.size = String(blob.size);
  $('result').hidden = false;
  $('ytTitle').value = `Proof of Thought: ${meta.title || 'Untitled'}`;
  $('ytDesc').value = description();
  $('status').textContent = `Done: ${(blob.size / 1e6).toFixed(1)} MB ${ext.toUpperCase()} video.`;
  $('make').disabled = false;
}

function description() {
  const lines = [
    `A replay of how "${meta.title || 'Untitled'}" was written, rebuilt from the keystroke record kept on the writer\u2019s device. Nothing was screen-recorded.`,
    '',
    ...CATEGORIES.filter((c) => summary.shares[c]).map((c) => `${NAMES[c]}: ${summary.shares[c]}%`),
    '',
    `${summary.words} words, ${summary.sessions} writing session${summary.sessions === 1 ? '' : 's'}, ${summary.aiInteractions} AI chat${summary.aiInteractions === 1 ? '' : 's'}, ${summary.observed}% observed while written.`,
    '',
    'Check the signed summary (opens in your browser, nothing is sent anywhere):',
    card.link,
    '',
    `Record fingerprint: ${meta.head}`,
    `Text fingerprint (SHA-256): ${summary.textHash}`,
  ];
  return lines.join('\n');
}

$('make').addEventListener('click', () => make().catch((e) => {
  $('status').textContent = 'Could not make the video: ' + e.message;
  $('make').disabled = false;
}));
$('copyDesc').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('ytDesc').value);
  $('copyDesc').textContent = 'Copied';
  setTimeout(() => ($('copyDesc').textContent = 'Copy description'), 1500);
});

// For tests: draw one frame without recording.
window.__pot = {
  ready: () => !!film,
  frame: async (t) => {
    if (!card) card = await makeCard();
    draw(t);
    return { intro: INTRO, body, outro: OUTRO, link: card.link };
  },
};

load();
