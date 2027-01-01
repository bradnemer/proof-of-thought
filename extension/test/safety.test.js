import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromExtension, pageSite, aiHost, siteOf, cleanEdits, cleanAi, AI_SITES } from '../src/guard.js';
import { patternOf, writingSites } from '../src/sites.js';

const ID = 'abcdefghijklmnopabcdefghijklmnop';
test('extension pages are recognised by origin, including those in tabs', () => {
  const ext = { id: ID, origin: `chrome-extension://${ID}` };
  assert.ok(fromExtension(ext, ID));
  assert.ok(fromExtension({ ...ext, tab: { id: 1 } }, ID));
  assert.ok(!fromExtension({ id: ID, origin: 'https://a.test', url: `chrome-extension://${ID}/x`, tab: {} }, ID));
  assert.ok(!fromExtension({ id: ID, url: `chrome-extension://${ID}/x` }, ID));
  assert.ok(!fromExtension({ ...ext, id: 'other' }, ID));
});

test('page messages speak only for their own site', () => {
  const page = { id: ID, tab: {}, frameId: 0, origin: 'https://a.test', url: 'https://b.test/x' };
  assert.equal(pageSite(page, ID), 'https://a.test');
  assert.equal(pageSite({ ...page, frameId: 3 }, ID), null);
  assert.equal(pageSite({ ...page, tab: undefined }, ID), null);
  assert.equal(pageSite({ ...page, origin: 'null', url: 'file:///home/a.html' }, ID), siteOf('file:///home/b.html'));
  assert.equal(aiHost('https://claude.ai'), 'claude.ai');
  assert.equal(aiHost('http://claude.ai'), null);
  assert.equal(aiHost('https://claude.ai.evil.test'), null);
});

test('only known event kinds and fields are kept', () => {
  assert.deepEqual(cleanEdits([{ type: 'edit', t: 1, pos: 0, del: 0, ins: 'a', kind: 'typed', h: 'x' }, { type: 'label', t: 1 }, null, { type: 'edit', t: 1, pos: '0', del: 0, ins: 'a', kind: 'typed' }]),
    [{ type: 'edit', t: 1, pos: 0, del: 0, ins: 'a', kind: 'typed' }]);
  assert.deepEqual(cleanEdits('no'), []);
  assert.equal(cleanAi({ type: 'ai_prompt', t: 1, id: 'c', text: 'hi', site: 'fake' }, 'claude.ai').site, 'claude.ai');
  assert.equal(cleanAi({ type: 'start', t: 1, text: '' }, 'claude.ai'), null);
});

test('the content script and the service worker agree on the AI sites', () => {
  const src = fs.readFileSync(new URL('../src/content/content.js', import.meta.url), 'utf8');
  const list = src.match(/const AI_SITES = \[(.*?)\]/s)[1].match(/'([^']+)'/g).map((s) => s.slice(1, -1));
  assert.deepEqual(list, AI_SITES);
});

test('the extension starts with access to no site, and no page can load its files', () => {
  const m = JSON.parse(fs.readFileSync(new URL('../manifest.json', import.meta.url)));
  assert.equal(m.host_permissions, undefined);
  assert.equal(m.content_scripts, undefined);
  assert.equal(m.web_accessible_resources, undefined);
  assert.ok(!m.permissions.includes('tabs'));
  assert.match(m.content_security_policy.extension_pages, /connect-src 'self'/);
});

test('site patterns, and AI sites listed apart from writing sites', () => {
  assert.equal(patternOf('https://a.test'), 'https://a.test/*');
  assert.equal(patternOf('http://localhost:8080'), 'http://localhost:8080/*');
  for (const bad of ['file:', null, 'https://a.test/x', 'chrome://settings', 'null']) assert.equal(patternOf(bad), null);
  assert.deepEqual(writingSites(['https://claude.ai/*', 'https://b.test/*', 'http://a.test:80/*']), ['http://a.test:80/*', 'https://b.test/*']);
});

test('the homepage and sample report load nothing from other sites', () => {
  for (const f of ['../../index.html', '../../report/index.html', '../../support/index.html', '../../privacy/index.html', '../../fonts/fonts.css']) {
    const src = fs.readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /<(link|script|img|iframe)[^>]*(href|src)="(https?:)?\/\/|url\(["']?(https?:)?\/\/|@import/);
  }
});

test('the Support page shares the homepage menu, and all its pictures exist', () => {
  const read = (f) => fs.readFileSync(new URL('../../' + f, import.meta.url), 'utf8');
  const menu = (html) => [...html.match(/<nav [^]*?<\/nav>/)[0].matchAll(/<a[^>]*>([^<]+)</g)].map((m) => m[1]);
  const support = read('support/index.html');
  assert.deepEqual(menu(support), menu(read('index.html')));
  assert.deepEqual(menu(read('privacy/index.html')), menu(support));
  const pics = [...support.matchAll(/<img src="(img\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(pics.length);
  for (const p of pics) assert.ok(fs.existsSync(new URL('../../support/' + p, import.meta.url)), p);
});

test('the store file is ready: plain name, short description, and the version the Support page names', () => {
  const m = JSON.parse(fs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  assert.equal(m.name, 'Proof of Thought');
  assert.ok(m.description.length <= 132);
  assert.ok(fs.readFileSync(new URL('../../support/index.html', import.meta.url), 'utf8').includes(`The current version is ${m.version}.`));
});
