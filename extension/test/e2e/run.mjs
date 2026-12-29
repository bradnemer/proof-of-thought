// End-to-end check: load the unpacked extension, record typing, a fake AI
// chat, a paste of its reply, then read the report and export a proof.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require(require('node:child_process').execSync('npm root -g').toString().trim() + '/playwright')); }
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { serve, chat as chatPage } from './pages.js';

const ext = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const shots = process.argv[2] || os.tmpdir();
const server = await serve();
const base = `http://localhost:${server.address().port}`;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pot-'));
const launch = () => chromium.launchPersistentContext(profile, {
  headless: true,
  channel: 'chromium',
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  viewport: { width: 1280, height: 900 },
  permissions: ['clipboard-read', 'clipboard-write'],
});
let ctx = await launch();
const fail = (m) => { console.error('FAIL', m); process.exitCode = 1; };
try {
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const extId = sw.url().split('/')[2];

  // Upgrade from version 0.1: its readable key must be moved, kept, and deleted.
  const popupUrl = `chrome-extension://${extId}/src/pages/popup.html`;
  const setup = await ctx.newPage();
  await setup.goto(popupUrl);
  await setup.waitForTimeout(300);
  // The browser itself must stop the extension from connecting anywhere.
  for (const [who, w] of [['worker', sw], ['page', setup]]) {
    if (await w.evaluate((u) => fetch(u, { mode: 'no-cors' }).then(() => true, () => false), base + '/leak')) fail(`the extension's ${who} can connect out`);
  }
  const oldX = await setup.evaluate(async () => {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const jwk = { publicJwk: await crypto.subtle.exportKey('jwk', pair.publicKey), privateJwk: await crypto.subtle.exportKey('jwk', pair.privateKey) };
    await new Promise((ok) => {
      const o = indexedDB.open('proof-of-thought', 1);
      o.onsuccess = () => {
        const t = o.result.transaction('keys', 'readwrite');
        t.objectStore('keys').clear();
        t.oncomplete = () => { o.result.close(); ok(); };
      };
    });
    await chrome.storage.local.set({ deviceKey: jwk });
    return jwk.publicJwk.x;
  });
  await ctx.close();
  ctx = await launch();
  // The recorder only listens on real AI chat sites, so show the fake chat there.
  await ctx.route('https://chatgpt.com/**', (route) => route.fulfill({ contentType: 'text/html', body: chatPage }));
  // Every request that is not a page this test opened itself.
  const outside = [];
  ctx.on('request', (r) => {
    if (!/^(http:\/\/(localhost|127\.0\.0\.1):|https:\/\/chatgpt\.com\/|chrome-extension:|blob:|data:)/.test(r.url())) outside.push(r.url());
  });
  const after = await ctx.newPage();
  await after.goto(popupUrl);
  await after.waitForTimeout(500);
  const moved = await after.evaluate(async () => {
    const { deviceKey } = await import('../keys.js');
    const left = Object.keys(await chrome.storage.local.get('deviceKey')).length;
    const k = await deviceKey();
    return { x: k.publicJwk.x, extractable: k.privateKey.extractable, left };
  });
  if (moved.x !== oldX || moved.extractable || moved.left) fail('old key was not moved safely: ' + JSON.stringify(moved));
  await after.close();
  console.log('old key moved; outside connections blocked');

  const page = await ctx.newPage();
  await page.goto(base + '/essay');
  await page.click('#essay');
  // Start recording the way the popup does.
  const popup = await ctx.newPage();
  await popup.goto(`chrome-extension://${extId}/src/pages/popup.html`);
  const tabId = await popup.evaluate(async (u) => (await chrome.tabs.query({ url: u + '/*' }))[0].id, base);
  const started = await popup.evaluate((tabId) => chrome.runtime.sendMessage({ type: 'start', tabId }), tabId);
  if (!started.ok) throw new Error('start failed: ' + started.reason);
  const proofId = started.proofId;

  await page.bringToFront();
  await page.click('#essay');
  await page.keyboard.type('I grew up reading the police blotter at breakfast. ', { delay: 15 });
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('. ', { delay: 15 });

  // Fake AI chat: an ideas prompt, then a drafting prompt whose reply is copied.
  const chat = await ctx.newPage();
  await chat.goto('https://chatgpt.com/');
  await chat.fill('#box', 'What are some examples of communities replacing papers?');
  await chat.click('#send');
  await chat.waitForTimeout(5200);
  await chat.fill('#box', 'Write a summary of research on news deserts');
  await chat.click('#send');
  await chat.waitForTimeout(5200);

  // Paste the AI reply's second sentence into the essay.
  await page.bringToFront();
  await page.click('#essay');
  await page.keyboard.press('End');
  await page.evaluate((t) => navigator.clipboard.writeText(t), 'Municipal borrowing costs tend to rise after a local paper closes, and fewer candidates run for office. ');
  await page.keyboard.press('Control+V');
  await page.keyboard.type('Libraries could host community reporters, so local news becomes something everyone owns.', { delay: 10 });
  // Text changed by a script, with no input event: should count as unobserved.
  await page.evaluate(() => { document.getElementById('essay').value += ' [added by script]'; });
  await page.waitForTimeout(3500);

  // What a hijacked web page could try, from inside the content script's world.
  const inPage = async (target, code) => {
    const cdp = await ctx.newCDPSession(target);
    const worlds = [];
    cdp.on('Runtime.executionContextCreated', (e) => worlds.push(e.context));
    await cdp.send('Runtime.enable');
    const w = worlds.find((c) => c.origin === `chrome-extension://${extId}`);
    if (!w) throw new Error('no content script on ' + target.url());
    const r = await cdp.send('Runtime.evaluate', { contextId: w.id, awaitPromise: true, returnByValue: true, expression: code });
    await cdp.detach();
    return r.result.value;
  };
  const ask = (msg) => `Promise.race([chrome.runtime.sendMessage(${JSON.stringify(msg)}).then((r) => JSON.stringify(r ?? 'refused'), () => '"refused"'), new Promise((r) => setTimeout(r, 1500, '"refused"'))])`;
  const countNow = () => popup.evaluate(async (id) => (await chrome.storage.local.get('proofs')).proofs[id].count, proofId);
  const store = await inPage(page, `chrome.storage.local.get(null).then(() => 'readable', () => 'blocked')`);
  if (store !== 'blocked') fail('a page can read extension storage');
  for (const type of ['status', 'sign', 'start', 'stop', 'remove', 'label']) {
    const got = await inPage(page, ask({ type, tabId, proofId, level: 'full', chatId: 'x', label: 'review' }));
    if (got !== '"refused"') fail(`a page can send ${type}: ${String(got).slice(0, 80)}`);
  }
  const elsewhere = await ctx.newPage();
  await elsewhere.goto(base.replace('localhost', '127.0.0.1') + '/other');
  await elsewhere.waitForTimeout(500);
  const before = await countNow();
  const forged = { type: 'edit', t: 1, pos: 0, del: 0, ins: 'forged', kind: 'typed' };
  await inPage(elsewhere, ask({ type: 'events', proofId, events: [forged] }));
  await inPage(elsewhere, ask({ type: 'attach', proofId }));
  await inPage(elsewhere, ask({ type: 'ai', event: { type: 'ai_prompt', t: 1, id: 'c', text: 'forged' } }));
  await inPage(page, ask({ type: 'events', proofId, events: [{ type: 'label', t: 1, id: 'c', label: 'review' }] }));
  await page.waitForTimeout(300);
  const extra = await popup.evaluate(async ([id, n]) => {
    const all = Object.entries(await chrome.storage.local.get(null)).filter(([k]) => k.startsWith('ev:' + id)).flatMap(([, v]) => v);
    return all.filter((e) => e.i >= n && (e.t === 1 || !['edit', 'check'].includes(e.type)));
  }, [proofId, before]);
  if (extra.length) fail('forged events were recorded: ' + JSON.stringify(extra));
  await elsewhere.close();
  console.log('page attacks refused');

  const report = await ctx.newPage();
  await report.goto(`chrome-extension://${extId}/src/pages/report.html?id=${proofId}`);
  await report.waitForSelector('#cats li');
  await report.waitForTimeout(800);
  const live = await page.inputValue('#essay');
  const docText = await report.locator('#doc').innerText();
  if (docText !== live) fail(`report text differs from page text:\n${JSON.stringify(docText)}\n${JSON.stringify(live)}`);
  const cats = await report.locator('#cats li').allInnerTexts();
  console.log(cats.map((c) => c.split('\n').slice(0, 2).join(' ')).join('\n'));
  const meta = await report.locator('#meta').innerText();
  console.log(meta);
  const ledger = await report.locator('#ledger tbody tr').count();
  if (ledger !== 2) fail('expected 2 AI chats in the ledger, got ' + ledger);
  const checks = await report.locator('#checks li b').allInnerTexts();
  console.log(checks.join(' | '));
  if (!checks[0].includes('unaltered')) fail('chain not intact');

  const spans = await report.locator('#doc span').evaluateAll((ns) => ns.map((n) => [n.dataset.c, n.textContent]));
  const catOf = (needle) => spans.find(([, t]) => t.includes(needle))?.[0];
  const pastes = await report.locator('.sg').nth(4).locator('.v').innerText();
  if (pastes !== '1') fail('expected 1 paste, got ' + pastes);
  if (catOf('Municipal') !== 'g') fail('pasted AI text should be g, is ' + catOf('Municipal'));
  if (catOf('I grew up') !== 'h') fail('typed text should be h, is ' + catOf('I grew up'));
  if (catOf('added by script') !== 'u') fail('script text should be u, is ' + catOf('added by script'));
  if (catOf('community reporters') !== 'i') fail('inspired text should be i, is ' + catOf('community reporters'));
  await report.screenshot({ path: path.join(shots, 'report.png'), fullPage: true });

  // Confirm a label, then export and verify a full proof.
  await report.locator('#ledger tbody tr').first().locator('select').selectOption('review');
  await report.waitForTimeout(800);
  const src = await report.locator('#ledger tbody tr').first().locator('.src').last().innerText();
  if (!src.includes('Confirmed')) fail('label not confirmed: ' + src);
  const proof = await report.evaluate(() => chrome.runtime.sendMessage({ type: 'sign', proofId: new URLSearchParams(location.search).get('id'), level: 'full' }));
  if (proof.proof.signature.publicKey.x !== oldX) fail('the proof was not signed with the kept key');
  const startEvent = proof.proof.events.find((e) => e.type === 'start');
  if (startEvent.url || startEvent.host !== 'localhost') fail('a full address was recorded: ' + JSON.stringify(startEvent));
  if ('timestamps' in proof.proof || 'anchors' in proof.proof) fail('proof still has timestamps');
  const verify = await ctx.newPage();
  await verify.goto(`chrome-extension://${extId}/src/pages/verify.html`);
  const file = path.join(profile, 'proof.json');
  fs.writeFileSync(file, JSON.stringify(proof.proof));
  await verify.setInputFiles('#file', file);
  await verify.fill('#text', live);
  await verify.click('#go');
  await verify.waitForSelector('.verdict');
  const verdict = await verify.locator('.verdict').innerText();
  console.log('verify:', verdict, '|', (await verify.locator('li b').allInnerTexts()).join(' | '));
  if (!verdict.includes('checks out') || verdict.includes('not')) fail('proof did not verify');
  await verify.screenshot({ path: path.join(shots, 'verify.png'), fullPage: true });

  // Tampered proof must fail.
  proof.proof.summary.shares.h += 5;
  fs.writeFileSync(file, JSON.stringify(proof.proof));
  await verify.setInputFiles('#file', file);
  await verify.click('#go');
  await verify.waitForTimeout(300);
  if (!(await verify.locator('.verdict').innerText()).includes('does not')) fail('tampered proof passed');

  // Share a summary card: signed, carried in the link.
  await report.bringToFront();
  await report.click('#share');
  await report.waitForSelector('#sharebox:not([hidden])');
  const link = await report.inputValue('#link');
  console.log('card link:', link.length, 'characters');
  if (!/^https:\/\/bradnemer\.github\.io\/proof-of-thought\/card\/#p=[A-Za-z0-9_-]+$/.test(link)) fail('bad card link ' + link.slice(0, 80));
  // Open the card the way a reader would: the repository's static page, no extension code involved.
  const reader = await ctx.newPage();
  await reader.goto(base + '/card/' + link.slice(link.indexOf('#')));
  await reader.waitForSelector('.card');
  const cardText = await reader.locator('.card').innerText();
  if (!cardText.includes('Test essay')) fail('card has no title');
  if (!/Human written\s+\d+%/.test(cardText)) fail('card has no breakdown');
  const cardChecks = await reader.locator('.checks li b').allInnerTexts();
  console.log('card:', (await reader.locator('.verdict').innerText()), '|', cardChecks.join(' | '));
  if (!cardChecks.includes('Signature valid')) fail('card signature not valid');
  if (!cardChecks.includes('Date not independently confirmed')) fail('card does not say its date is unconfirmed');
  const width = await reader.locator('.bar span').first().evaluate((n) => n.getBoundingClientRect().width);
  if (!(width > 0)) fail('the card page policy blocked the bar styles');
  await reader.fill('textarea', live);
  await reader.waitForTimeout(200);
  const match = await reader.locator('.match').innerText();
  if (!match.includes('Exactly')) fail('pasted text did not match: ' + match);
  await reader.screenshot({ path: path.join(shots, 'card.png'), fullPage: true });
  await reader.goto(base + '/card/#p=broken');
  await reader.waitForTimeout(300);
  if (!(await reader.locator('main').innerText()).includes('damaged')) fail('broken link not reported');

  // Replay video: draw key frames, scan the QR code, then record a short video.
  const video = await ctx.newPage();
  await video.goto(`chrome-extension://${extId}/src/pages/video.html?id=${proofId}&seconds=4`);
  await video.waitForFunction(() => window.__pot?.ready());
  const timing = await video.evaluate(() => window.__pot.frame(1));
  await video.locator('canvas').screenshot({ path: path.join(shots, 'video-intro.png') });
  await video.evaluate((t) => window.__pot.frame(t), timing.intro + timing.body * 0.6);
  await video.locator('canvas').screenshot({ path: path.join(shots, 'video-replay.png') });
  await video.evaluate((t) => window.__pot.frame(t), timing.intro + timing.body + 2);
  const shot = path.join(shots, 'video-outro.png');
  await video.locator('canvas').screenshot({ path: shot });
  // Read the QR code from the canvas pixels at full resolution.
  const px = await video.evaluate(() => {
    const c = document.getElementById('canvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height);
    return { w: d.width, h: d.height, data: Array.from(d.data) };
  });
  const jsQR = require(path.join(ext, 'node_modules/jsqr'));
  const qr = jsQR(Uint8ClampedArray.from(px.data), px.w, px.h);
  if (!qr) fail('QR code in the video could not be read');
  else {
    console.log('video QR:', qr.data.length, 'characters; matches the page link:', qr.data === timing.link);
    if (qr.data !== timing.link) fail('QR does not hold the card link');
    // The QR's card opens and checks out on the static page.
    const qrCard = await ctx.newPage();
    await qrCard.goto(base + '/card/' + qr.data.slice(qr.data.indexOf('#')));
    await qrCard.waitForSelector('.card');
    const qrChecks = await qrCard.locator('.checks li b').allInnerTexts();
    console.log('video card:', qrChecks.join(' | '));
    if (!qrChecks.includes('Signature valid')) fail('video card signature invalid');
    if (!(await qrCard.locator('.checks').innerText()).includes('replay video')) fail('video card should mention the video');
  }
  await video.click('#make');
  await video.waitForSelector('#result:not([hidden])', { timeout: 60000 });
  const size = +(await video.locator('#download').getAttribute('data-size'));
  const name = await video.locator('#download').getAttribute('download');
  console.log('video file:', name, size, 'bytes');
  if (!(size > 20000)) fail('video file too small');
  const desc = await video.inputValue('#ytDesc');
  if (!/#q=[A-Z2-7]+/.test(desc)) fail('description lacks the card link');
  if (desc.length > 5000) fail('description longer than YouTube allows: ' + desc.length);

  console.log('requests to outside sites:', outside.length);
  if (outside.length) fail('something contacted ' + outside.join(', '));

  await popup.reload();
  await popup.waitForTimeout(300);
  await popup.screenshot({ path: path.join(shots, 'popup.png') });
  console.log(process.exitCode ? 'E2E FAILED' : 'E2E PASSED');
} finally {
  await ctx.close();
  server.close();
}
