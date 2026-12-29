// End-to-end check: load the unpacked extension, record typing, a fake AI
// chat, a paste of its reply, then read the report and make the video.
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

  const popupUrl = `chrome-extension://${extId}/src/pages/popup.html`;
  const setup = await ctx.newPage();
  await setup.goto(popupUrl);
  await setup.waitForTimeout(300);
  // The browser itself must stop the extension from connecting anywhere.
  for (const [who, w] of [['worker', sw], ['page', setup]]) {
    if (await w.evaluate((u) => fetch(u, { mode: 'no-cors' }).then(() => true, () => false), base + '/leak')) fail(`the extension's ${who} can connect out`);
  }
  // Leave behind what version 0.1 stored: a key, a signed record and full addresses.
  await setup.evaluate(async () => {
    indexedDB.open('proof-of-thought', 1);
    await chrome.storage.local.remove('layout');
    await chrome.storage.local.set({
      deviceKey: { privateJwk: { d: 'secret' } },
      proofs: { old: { id: 'old', docKey: 'https://a.test/x', host: 'a.test', title: 'Old', updatedAt: 1, count: 2, head: 'ff', stamps: [1], anchors: [1] } },
      'ev:old:0': [{ type: 'start', t: 1, i: 0, h: 'aa', url: 'https://a.test/x?token=secret' }, { type: 'edit', t: 2, i: 1, h: 'bb', pos: 0, del: 0, ins: 'Hi', kind: 'typed' }],
    });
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
  const all = await after.evaluate(() => chrome.storage.local.get(null));
  if (/secret|deviceKey|stamps|anchors|"h"/.test(JSON.stringify(all))) fail('old signing data or addresses are still stored: ' + JSON.stringify(all));
  if (all['ev:old:0']?.[1].ins !== 'Hi' || all['ev:old:0'][0].host !== 'a.test') fail('the old record was damaged: ' + JSON.stringify(all));
  if ((await after.evaluate(() => indexedDB.databases())).length) fail('the old key database is still there');
  await after.evaluate(() => chrome.runtime.sendMessage({ type: 'remove', proofId: 'old' }));
  await after.close();
  console.log('old records upgraded; outside connections blocked');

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
  await chat.waitForTimeout(500);
  const stored = (needle) => popup.evaluate(async (n) => JSON.stringify(await chrome.storage.local.get(null)).includes(n), needle);
  const tabIs = async (want) => {
    const got = await popup.evaluate(async () => (await chrome.runtime.sendMessage({ type: 'status', tabId: (await chrome.tabs.query({ url: 'https://chatgpt.com/*' }))[0].id })).ai.state);
    if (got !== want) fail(`AI tab should be ${want}, is ${got}`);
  };
  // The panel is in a closed shadow root, out of reach of selectors, so click by position.
  const YES = [1015, 852];
  const NO = [1100, 852];
  const STOP = [1230, 864];
  await chat.screenshot({ path: path.join(shots, 'ai-ask.png') });
  // Before an answer, and after a no, nothing is recorded.
  await tabIs('ask');
  await chat.fill('#box', 'private one');
  await chat.click('#send');
  await chat.evaluate(() => { const h = document.documentElement.lastElementChild; h.click(); h.shadowRoot?.querySelector('button')?.click(); });
  await tabIs('ask');
  await chat.mouse.click(...NO);
  await chat.waitForTimeout(300);
  await tabIs('off');
  await chat.fill('#box', 'private two');
  await chat.click('#send');
  await chat.waitForTimeout(400);
  if (await stored('private ')) fail('a prompt was recorded without permission');
  // Change of mind in the extension menu, then stop and start in the page.
  await popup.evaluate(async (proofId) => chrome.runtime.sendMessage({ type: 'aiSet', proofId, tabId: (await chrome.tabs.query({ url: 'https://chatgpt.com/*' }))[0].id }), proofId);
  await chat.waitForTimeout(300);
  await chat.screenshot({ path: path.join(shots, 'ai-on.png') });
  await tabIs('on');
  await chat.mouse.click(...STOP);
  await chat.waitForTimeout(300);
  await tabIs('off');
  // Go back to not answered, as a new recording does, then say yes in the page.
  await popup.evaluate(async () => {
    await chrome.storage.session.remove('ai');
    for (const t of await chrome.tabs.query({ url: 'https://chatgpt.com/*' })) await chrome.tabs.sendMessage(t.id, { type: 'pot-ai' }).catch(() => {});
  });
  await chat.waitForTimeout(300);
  await chat.mouse.click(...YES);
  await chat.waitForTimeout(300);
  await tabIs('on');
  await chat.fill('#box', 'What are some examples of communities replacing papers?');
  await chat.click('#send');
  await chat.waitForTimeout(5200);
  await chat.fill('#box', 'Write a summary of research on news deserts');
  await chat.click('#send');
  await chat.waitForTimeout(5200);

  // Half an hour without writing pauses the tab. Move the clocks back to test it.
  const shift = (ms) => popup.evaluate(async ([id, ms]) => {
    const { proofs } = await chrome.storage.local.get('proofs');
    proofs[id].editedAt += ms;
    const { ai } = await chrome.storage.session.get('ai');
    for (const e of Object.values(ai)) e.at += ms;
    await chrome.storage.local.set({ proofs });
    await chrome.storage.session.set({ ai });
  }, [proofId, ms]);
  await shift(-31 * 60000);
  await tabIs('paused');
  await chat.fill('#box', 'private three');
  await chat.click('#send');
  await chat.waitForTimeout(400);
  if (await stored('private ')) fail('a prompt was recorded while paused');
  await chat.screenshot({ path: path.join(shots, 'ai-paused.png') });
  await chat.mouse.click(...YES);
  await chat.waitForTimeout(300);
  await tabIs('on');
  console.log('AI tab: asks, declines, stops and pauses');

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
  for (const type of ['status', 'start', 'stop', 'remove', 'label', 'removeChat', 'aiSet']) {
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
  // Stand in for Chrome's built-in model, which this browser does not have.
  await report.addInitScript(() => {
    window.LanguageModel = {
      availability: async () => 'available',
      create: async () => ({ clone: async () => ({ prompt: async (p) => JSON.stringify({ label: /Write/.test(p) ? 'drafting' : 'ideas' }), destroy() {} }), destroy() {} }),
    };
  });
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
  if (!checks.includes('Every edit replays cleanly')) fail('edits did not replay');

  const spans = await report.locator('#doc span').evaluateAll((ns) => ns.map((n) => [n.dataset.c, n.textContent]));
  const catOf = (needle) => spans.find(([, t]) => t.includes(needle))?.[0];
  const pastes = await report.locator('.sg').nth(4).locator('.v').innerText();
  if (pastes !== '1') fail('expected 1 paste, got ' + pastes);
  if (catOf('Municipal') !== 'g') fail('pasted AI text should be g, is ' + catOf('Municipal'));
  if (catOf('I grew up') !== 'h') fail('typed text should be h, is ' + catOf('I grew up'));
  if (catOf('added by script') !== 'u') fail('script text should be u, is ' + catOf('added by script'));
  if (catOf('community reporters') !== 'i') fail('inspired text should be i, is ' + catOf('community reporters'));
  await report.screenshot({ path: path.join(shots, 'report.png'), fullPage: true });

  // The model's answers are saved; the writer can change one, or remove a chat.
  const row = report.locator('#ledger tbody tr').first();
  const source = () => row.locator('.src').last().innerText();
  if (!(await source()).includes('built-in model')) fail('model label not used: ' + (await source()));
  await row.locator('select').selectOption('review');
  await report.waitForTimeout(500);
  if (!(await source()).includes('Set by you')) fail('writer label not used: ' + (await source()));
  const starts = await popup.evaluate(async (id) => (await chrome.storage.local.get(`ev:${id}:0`))[`ev:${id}:0`].filter((e) => e.type === 'start'), proofId);
  if (starts.some((e) => e.url) || starts[0].host !== 'localhost') fail('a full address was recorded: ' + JSON.stringify(starts));
  report.on('dialog', (d) => d.accept());
  await row.locator('button').click();
  await report.waitForTimeout(500);
  if (await stored('communities replacing') || await stored('host community reporters who')) fail('a removed chat is still stored');
  if ((await report.locator('#ledger tbody tr').count()) !== 1) fail('the removed chat is still listed');
  if (!(await report.locator('#checks').innerText()).includes('1 AI chat removed')) fail('the report does not say a chat was removed');
  if ((await report.locator('#doc').innerText()) !== live) fail('removing a chat changed the text');

  // Time-lapse video: draw key frames, then record a short one.
  const video = await ctx.newPage();
  await video.goto(`chrome-extension://${extId}/src/pages/video.html?id=${proofId}&seconds=4`);
  await video.waitForFunction(() => window.__pot?.ready());
  const timing = await video.evaluate(() => window.__pot.frame(1));
  await video.locator('canvas').screenshot({ path: path.join(shots, 'video-intro.png') });
  await video.evaluate((t) => window.__pot.frame(t), timing.intro + timing.body * 0.6);
  await video.locator('canvas').screenshot({ path: path.join(shots, 'video-replay.png') });
  await video.evaluate((t) => window.__pot.frame(t), timing.intro + timing.body + 2);
  await video.locator('canvas').screenshot({ path: path.join(shots, 'video-outro.png') });
  await video.click('#make');
  await video.waitForSelector('#result:not([hidden])', { timeout: 60000 });
  const size = +(await video.locator('#download').getAttribute('data-size'));
  const name = await video.locator('#download').getAttribute('download');
  console.log('video file:', name, size, 'bytes');
  if (!(size > 20000)) fail('video file too small');
  const desc = await video.inputValue('#ytDesc');
  if (!desc.includes('1 AI chat removed') || /https?:/.test(desc)) fail('unexpected description: ' + desc);
  if (desc.length > 5000) fail('description longer than YouTube allows: ' + desc.length);

  console.log('requests to outside sites:', outside.length);
  if (outside.length) fail('something contacted ' + outside.join(', '));

  await popup.reload();
  await popup.waitForTimeout(300);
  await popup.setViewportSize({ width: 372, height: 560 });
  await popup.screenshot({ path: path.join(shots, 'popup.png') });
  console.log(process.exitCode ? 'E2E FAILED' : 'E2E PASSED');
} finally {
  await ctx.close();
  server.close();
}
