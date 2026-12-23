// Live connections: two players see each other, move and chat, over WebSocket and over polling.
import assert from 'node:assert/strict';
import { io } from 'socket.io-client';
import { startServer } from './server.mjs';

const { base, join, stop } = await startServer();
try {
  const url = base.replace('/api', '');
  const open = (token, transport) => new Promise((ok, no) => {
    const s = io(url, { auth: { token }, transports: [transport], reconnection: false });
    s.seen = [];
    s.onAny((name, d) => s.seen.push([name, d]));
    s.on('snapshot', () => ok(s)); s.on('connect_error', no);
  });
  const [a, b] = [await join('live_a'), await join('live_b')];
  await assert.rejects(open(a, 'websocket'), /not_onboarded/);
  for (const token of [a, b]) assert.equal((await fetch(`${base}/me/profile`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: '{"appearance":{"body":"man"}}' })).status, 200);
  const until = async (s, test) => { for (let i = 0; i < 40; i++) { const hit = s.seen.find(test); if (hit) return hit; await new Promise((r) => setTimeout(r, 50)); } throw new Error(`never arrived; got ${s.seen.map((e) => e[0])}`); };
  await assert.rejects(open('not-a-token', 'websocket'), /unauthorized/);
  const A = await open(a, 'websocket'), B = await open(b, 'polling');
  assert.equal(A.io.engine.transport.name, 'websocket');
  assert.equal(B.io.engine.transport.name, 'polling');
  const text = 'Mambo vipi 🇹🇿';
  A.emit('chat', text);
  await until(B, ([, d]) => JSON.stringify(d ?? '').includes(text));
  await new Promise((r) => setTimeout(r, 1300)); // chat has a short cooldown
  B.emit('chat', 'Poa sana');
  await until(A, ([, d]) => JSON.stringify(d ?? '').includes('Poa sana'));
  // An impossible jump is put right by the server.
  A.emit('move', { x: 9999, z: 9999, ry: 0, m: 1 });
  await until(A, ([n]) => n === 'teleport');
  A.close(); B.close();
  console.log('ALL OK');
} finally { stop(); }
