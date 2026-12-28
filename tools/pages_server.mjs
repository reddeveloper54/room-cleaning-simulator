// Local stand-in for Cloudflare Pages, for testing PUBLIC_RELEASE: serves ONLY that folder, applies _headers, answers unknown
// paths with 404.html, revalidates with ETags. Usage: node tools/pages_server.mjs [port] [MB per second]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import zlib from 'node:zlib';
const ROOT = path.resolve(import.meta.dirname, '../PUBLIC_RELEASE'), PORT = +(process.argv[2] || 4180), RATE = +(process.argv[3] || 0) * 1e6;
const TYPES = { html: 'text/html; charset=utf-8', js: 'application/javascript', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', ico: 'image/vnd.microsoft.icon', webp: 'image/webp', wav: 'audio/wav', json: 'application/json', txt: 'text/plain; charset=utf-8' };
const rules = []; for (const l of fs.readFileSync(path.join(ROOT, '_headers'), 'utf8').split(/\r?\n/)) { if (/^\S/.test(l)) rules.push([new RegExp('^' + l.trim().replace(/[.]/g, '\\.').replace(/\*/g, '.*') + '$'), []]); else if (l.trim()) { const i = l.indexOf(':'); rules.at(-1)[1].push([l.slice(0, i).trim(), l.slice(i + 1).trim()]); } }
http.createServer(async (q, r) => {
  const p = decodeURIComponent(new URL(q.url, 'http://x').pathname); let f = path.join(ROOT, p === '/' ? 'index.html' : p), code = 200;
  if (!f.startsWith(ROOT) || p === '/_headers' || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { f = path.join(ROOT, '404.html'); code = 404; }
  const data = fs.readFileSync(f), ext = path.extname(f).slice(1), tag = '"' + crypto.createHash('md5').update(data).digest('hex') + '"';
  r.setHeader('Content-Type', TYPES[ext] ?? 'application/octet-stream'); r.setHeader('ETag', tag); r.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
  for (const [re, hs] of rules) if (re.test(p)) for (const [k, v] of hs) r.setHeader(k, v);
  if (code === 404) console.log('404', p);
  if (q.headers['if-none-match'] === tag) { r.writeHead(304); return r.end(); }
  const gz = /^(html|js|css|svg|json|txt)$/.test(ext) && /gzip/.test(q.headers['accept-encoding'] ?? ''); if (gz) r.setHeader('Content-Encoding', 'gzip');
  const out = gz ? zlib.gzipSync(data) : data; r.writeHead(code, gz ? {} : { 'Content-Length': out.length });
  if (!RATE) return r.end(out);
  for (let i = 0; i < out.length && !r.destroyed; i += 65536) { r.write(out.subarray(i, i + 65536)); await new Promise((s) => setTimeout(s, 65536 / RATE * 1000 * 6)); }
  r.end();
}).listen(PORT, '127.0.0.1', () => console.log('PUBLIC_RELEASE on http://127.0.0.1:' + PORT));
