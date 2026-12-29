import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fromExtension, pageSite, aiHost, siteOf, cleanEdits, cleanAi, AI_SITES } from '../src/guard.js';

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

test('the extension asks for no outside connections', () => {
  const m = JSON.parse(fs.readFileSync(new URL('../manifest.json', import.meta.url)));
  assert.equal(m.host_permissions, undefined);
  assert.match(m.content_security_policy.extension_pages, /connect-src 'self'/);
});
