// Restores a Wthme SQLite backup after checking it.
// Stop the Wthme server first.
// Usage: node scripts/restore-db.mjs path/to/study-backup.db
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const backup = process.argv[2] ? path.resolve(process.argv[2]) : '';
if (!backup || !fs.existsSync(backup)) {
  console.error('Usage: node scripts/restore-db.mjs path/to/study-backup.db');
  process.exit(1);
}

const check = new DatabaseSync(backup, { readOnly: true });
try {
  const result = check.prepare('PRAGMA integrity_check').get();
  const value = Object.values(result)[0];
  if (value !== 'ok') throw new Error(`Backup integrity check failed: ${value}`);
  const tables = check
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('users', 'rooms', 'activities')")
    .all();
  if (tables.length !== 3) throw new Error('This does not look like a Wthme database backup.');
} finally {
  check.close();
}

const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.resolve('data');
fs.mkdirSync(dataDir, { recursive: true });
const target = path.join(dataDir, 'study.db');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');

if (fs.existsSync(target)) {
  const safetyCopy = path.join(dataDir, `study-before-restore-${stamp}.db`);
  fs.copyFileSync(target, safetyCopy);
  console.log(`Current database kept at ${safetyCopy}`);
}

for (const suffix of ['-wal', '-shm']) fs.rmSync(`${target}${suffix}`, { force: true });
fs.copyFileSync(backup, target);
console.log(`Restored ${backup} to ${target}`);
console.log('Start Wthme again and check /api/ready.');
