import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { watch } from 'node:fs';
import { bundle } from './build.mjs';
const port = Number(process.env.PORT || 43129);
await bundle();
const server = http.createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path !== '/' && path !== '/index.html') return res.writeHead(404).end();
  const data = await readFile('dist/index.html');
  res.writeHead(200, {
    'Content-Type': 'text/html;charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': data.length,
  });
  res.end(data);
});
server.listen(port, '127.0.0.1', () => console.log('Afterlight · http://127.0.0.1:' + port + '/'));
let timer,
  chain = Promise.resolve();
for (const dir of ['src', 'js', 'public', 'style.css', 'index.html']) {
  watch(dir, { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      chain = chain.then(bundle).catch((e) => console.error(e.message));
    }, 100);
  });
}
