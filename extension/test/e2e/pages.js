// Test pages: an editor and the card page, served from localhost, and a fake
// AI chat that the test shows in place of a real chat site.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const repo = new URL('../../../', import.meta.url).pathname;

const editor = `<!doctype html><title>Test essay</title>
<h1>Essay</h1><textarea id="essay" style="width:600px;height:300px"></textarea>`;

export const chat = `<!doctype html><html><title>Fake AI</title>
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
    res.end(editor);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}
