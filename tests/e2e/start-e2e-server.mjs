// Starts the production server with a fresh temp database for Playwright tests.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wthme-e2e-'));

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: root,
  env: {
    ...process.env,
    NODE_ENV: 'test',
    DEV_MAIL_OUTBOX: '1',
    HOST: '127.0.0.1',
    WTHME_PORT: '8791',
    DATA_DIR: dataDir,
    COOKIE_SECURE: '0',
    ALLOWED_ORIGINS: '',
    TRUST_PROXY: '',
  },
  stdio: 'inherit',
});

function cleanup() {
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
  } catch {
    // Temp folder may be held by the database for a moment.
  }
}

const stop = () => {
  try {
    child.kill();
  } catch {
    // Already stopped.
  }
  setTimeout(() => {
    cleanup();
    process.exit(0);
  }, 200);
};

process.on('SIGINT', stop);
process.on('SIGTERM', stop);
child.on('exit', (code) => {
  cleanup();
  process.exit(code ?? 0);
});
