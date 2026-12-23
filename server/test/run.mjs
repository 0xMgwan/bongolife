// Runs every *.test.mjs here side by side, each against its own empty database.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const run = (f) => new Promise((done) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bongo-test-'));
  const p = spawn(process.execPath, [path.join(import.meta.dirname, f)], { env: { ...process.env, DATA_DIR: dir } });
  let out = '';
  p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
  p.on('close', (code) => {
    fs.rmSync(dir, { recursive: true, force: true });
    console.log(`${code === 0 ? '✓' : '✗'} ${f}${code === 0 ? '' : `\n${out}`}`);
    done(code === 0);
  });
});
const results = await Promise.all(fs.readdirSync(import.meta.dirname).filter((n) => n.endsWith('.test.mjs')).map(run));
process.exit(results.every(Boolean) ? 0 : 1);
