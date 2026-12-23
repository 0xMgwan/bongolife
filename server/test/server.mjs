// Starts the real game server on a free port with a throwaway database, for tests.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';

export async function startServer() {
  if (!process.env.DATA_DIR) throw new Error('Set DATA_DIR to a temporary folder (npm test does this).');
  const port = await new Promise((ok) => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const base = `http://127.0.0.1:${port}/api`;
  const server = spawn(process.execPath, [path.join(import.meta.dirname, '../src/index.js')], {
    env: { PATH: process.env.PATH, DATA_DIR: process.env.DATA_DIR, PORT: String(port), JWT_SECRET: 'test-only' }, stdio: ['ignore', 'ignore', 'inherit'],
  });
  for (let i = 0; ; i++) {
    try { await fetch(`${base}/ads/slots`); break; } catch (e) { if (i > 150) { server.kill(); throw e; } await new Promise((r) => setTimeout(r, 100)); }
  }
  const join = async (username) => {
    const r = await fetch(`${base}/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, name: username, agree: true, password: 'test-only-123' }) });
    const d = await r.json();
    assert(d.token, JSON.stringify(d));
    return d.token;
  };
  return { port, base, server, join, stop: () => server.kill() };
}
