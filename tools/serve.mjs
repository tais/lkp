// Tiny static server for local play. Answers this machine only, unless it is started with --lan: then other devices on
// the same network can play as well. Addresses from outside a private network are always turned away.
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PORT) || 5178, lan = process.argv.includes('--lan');
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
};
const near = ip => /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(String(ip).replace(/^::ffff:/, ''));
// What a browser needs to play, and nothing else in this folder.
const open = rel => rel === '/' || rel === '/index.html' || rel === '/style.css' || rel.startsWith('/src/');
http.createServer(async (req, res) => {
  try {
    const rel = path.posix.normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!near(req.socket.remoteAddress) || rel.split('/').some(p => p.startsWith('.')) || (lan && !open(rel))) { res.writeHead(403).end(); return; }
    let file = path.join(root, rel);
    if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    if ((await stat(file)).isDirectory()) file = path.join(file, 'index.html');
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  } catch { res.writeHead(404).end('not found'); }
}).on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Port ${port} is already in use. Is the game running already?` : e.message); process.exit(1); })
  .listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => {
    console.log(`Game running at http://localhost:${port}`);
    if (lan) for (const a of Object.values(os.networkInterfaces()).flat()) if (a.family === 'IPv4' && !a.internal && near(a.address)) console.log(`On other devices: http://${a.address}:${port}`);
  });
