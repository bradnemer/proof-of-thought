// Test pages: an editor and a fake AI chat served from localhost.
import http from 'node:http';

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
    res.setHeader('content-type', 'text/html');
    res.end(req.url.startsWith('/__pot_ai') ? chat : editor);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}
