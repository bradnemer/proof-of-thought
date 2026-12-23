// Test pages: an editor and a fake AI chat served from localhost.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { mockBitcoin } from '../fixtures/ots/mock.js';

const fixtures = new URL('../fixtures/tsa/', import.meta.url).pathname;
export const stamped = [];
export const anchored = [];
let btc = null;

// Local OpenTimestamps calendar (/ots) and block explorer (/btc).
function bitcoin(req, res) {
  res.setHeader('access-control-allow-origin', '*');
  if (req.method === 'OPTIONS') return res.end();
  const parts = [];
  req.on('data', (c) => parts.push(c));
  req.on('end', async () => {
    const p = req.url.replace(/^\/(ots|btc)/, '');
    if (p === '/digest') anchored.push(Date.now());
    const r = await btc.handle(req.method, p, Buffer.concat(parts));
    res.writeHead(r.status).end(Buffer.from(r.body));
  });
}
const repo = new URL('../../../', import.meta.url).pathname;

// A local RFC 3161 service signing with the test authority.
function tsa(req, res) {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-headers', 'content-type');
  if (req.method === 'OPTIONS') return res.end();
  const parts = [];
  req.on('data', (c) => parts.push(c));
  req.on('end', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tsa-'));
    fs.writeFileSync(path.join(tmp, 'q.der'), Buffer.concat(parts));
    execFileSync(fixtures + 'reply.sh', [path.join(tmp, 'q.der'), path.join(tmp, 'r.der')]);
    stamped.push(Date.now());
    res.setHeader('content-type', 'application/timestamp-reply');
    res.end(fs.readFileSync(path.join(tmp, 'r.der')));
  });
}

const editor = `<!doctype html><title>Test essay</title>
<h1>Essay</h1><textarea id="essay" style="width:600px;height:300px"></textarea>`;

const chat = `<!doctype html><html data-pot-quiet="600"><title>Fake AI</title>
<main><div id="log"></div><textarea id="box"></textarea><button aria-label="Send prompt" id="send">Send</button></main>
<script>
const REPLIES = {
  ideas: 'Some public libraries now host community reporters who cover council meetings, treating local news as a public good.',
  draft: 'Research on news deserts points to measurable consequences. Municipal borrowing costs tend to rise after a local paper closes, and fewer candidates run for office.',
};
document.getElementById('send').onclick = () => {
  const box = document.getElementById('box');
  const q = box.value; box.value = '';
  const p = document.createElement('p'); p.textContent = q; document.getElementById('log').append(p);
  setTimeout(() => {
    const a = document.createElement('p'); a.className = 'answer';
    a.textContent = /write|summary/i.test(q) ? REPLIES.draft : REPLIES.ideas;
    document.getElementById('log').append(a);
  }, 300);
};
</script></html>`;

export function serve() {
  const server = http.createServer((req, res) => {
    if (req.url === '/tsa') return tsa(req, res);
    if (/^\/(ots|btc)\//.test(req.url)) return bitcoin(req, res);
    // The repository's static card page, as GitHub Pages would serve it.
    const file = req.url.split('#')[0].split('?')[0];
    if (/^\/(card|extension)\//.test(file) && !file.includes('..')) {
      const full = path.join(repo, file.endsWith('/') ? file + 'index.html' : file);
      const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(full)] || 'application/octet-stream';
      if (!fs.existsSync(full)) return res.writeHead(404).end();
      res.setHeader('content-type', type);
      return res.end(fs.readFileSync(full));
    }
    res.setHeader('content-type', 'text/html');
    res.end(req.url.startsWith('/__pot_ai') ? chat : editor);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    btc = mockBitcoin({ calendarUrl: `http://127.0.0.1:${server.address().port}/ots` });
    resolve(server);
  }));
}
