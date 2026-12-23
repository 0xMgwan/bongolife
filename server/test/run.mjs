// Runs every *.test.mjs here, each against its own empty database.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let failed = 0;
for (const f of fs.readdirSync(import.meta.dirname).filter((n) => n.endsWith('.test.mjs'))) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bongo-test-'));
  const r = spawnSync(process.execPath, [path.join(import.meta.dirname, f)], { env: { ...process.env, DATA_DIR: dir }, stdio: 'inherit' });
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`${r.status === 0 ? '✓' : '✗'} ${f}`);
  if (r.status !== 0) failed++;
}
process.exit(failed ? 1 : 0);
