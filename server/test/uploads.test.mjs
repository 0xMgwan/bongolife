// Photo and voice uploads against a real server: good files are stored, bad ones get a clear error,
// and the server is still standing afterwards.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';

if (!process.env.DATA_DIR) throw new Error('Set DATA_DIR to a temporary folder (npm test does this).');
const port = await new Promise((ok) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => ok(p)); }); });
const base = `http://127.0.0.1:${port}/api`;
const server = spawn(process.execPath, [path.join(import.meta.dirname, '../src/index.js')], {
  env: { PATH: process.env.PATH, DATA_DIR: process.env.DATA_DIR, PORT: String(port), JWT_SECRET: 'test-only' }, stdio: ['ignore', 'ignore', 'inherit'],
});
try {
  for (let i = 0; ; i++) {
    try { await fetch(`${base}/ads/slots`); break; } catch (e) { if (i > 80) throw e; await new Promise((r) => setTimeout(r, 100)); }
  }
  const join = async (username) => {
    const r = await fetch(`${base}/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, name: username, agree: true, password: 'test-only-123' }) });
    const d = await r.json();
    assert(d.token, JSON.stringify(d));
    return d.token;
  };
  const a = await join('upl_a'), b = await join('upl_b');
  const send = async (url, token, field, bytes, fields = {}) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.append(k, v);
    if (bytes) f.append(field, new Blob([bytes]), 'file.bin');
    const r = await fetch(base + url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'x-lang': 'en' }, body: f });
    return { status: r.status, ...(await r.json()) };
  };
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200_000, 7)]);

  // A photo: stored, listed, and served back byte for byte with its caption.
  const ok = await send('/gist', a, 'photo', png, { caption: 'Habari Dar 🇹🇿', place: 'Kariakoo' });
  assert.equal(ok.status, 201, JSON.stringify(ok));
  const feed = await fetch(`${base}/gist`, { headers: { authorization: `Bearer ${a}` } }).then((r) => r.json());
  const post = (feed.posts || feed).find((p) => p.id === ok.id);
  assert.equal(post.caption, 'Habari Dar 🇹🇿');
  assert.deepEqual(Buffer.from(await (await fetch(new URL(post.image, base))).arrayBuffer()), png);

  // Too big, not a picture, wrong field, no file.
  assert.equal((await send('/gist', b, 'photo', Buffer.alloc(2_600_000, 1))).status, 400);
  assert.match((await send('/gist', b, 'photo', Buffer.from('<script>'))).error, /Invalid image/);
  assert.equal((await send('/gist', b, 'other', png)).status, 400);
  assert.match((await send('/gist', b, 'photo', null)).error, /No photo/);

  // A voice note.
  const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(4000, 3)]);
  const voice = await send('/messages/voice', a, 'audio', webm, { to: 'upl_b', duration: '3' });
  assert.equal(voice.status, 201, JSON.stringify(voice));

  // Cut-off and malformed requests: an error, never a crash or a hang (the multer 1.x problems).
  const raw = (headers, body) => new Promise((done) => {
    const s = net.connect(port, '127.0.0.1', () => { s.write(`POST /api/gist HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${b}\r\nConnection: close\r\n${headers}\r\n\r\n${body}`); });
    let out = '';
    s.on('data', (d) => (out += d)).on('close', () => done(out)).on('error', () => done(out));
    setTimeout(() => s.destroy(), 1500);
  });
  const part = '--X\r\nContent-Disposition: form-data; name="photo"; filename="a.png"\r\n\r\nhalf';
  const cut = await raw(`Content-Type: multipart/form-data; boundary=X\r\nContent-Length: ${part.length}`, part);
  assert.match(cut, /^HTTP\/1.1 4\d\d/, `cut-off upload: ${cut.split('\r\n')[0]}`);
  const none = await raw('Content-Type: multipart/form-data\r\nContent-Length: 4', 'oops');
  assert.match(none, /^HTTP\/1.1 4\d\d/, `no boundary: ${none.split('\r\n')[0]}`);
  await raw('Content-Type: multipart/form-data; boundary=X\r\nContent-Length: 900000', part); // sender vanishes half way
  assert.equal((await send('/gist', b, 'photo', png)).status, 201);
  assert.equal(server.exitCode, null);
  console.log('ALL OK');
} finally { server.kill(); }
