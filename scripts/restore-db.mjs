// Restores a Wthme SQLite backup after checking it.
// Stop the Wthme server first — this script refuses to run while it is up.
// Usage: node scripts/restore-db.mjs path/to/study-backup.db
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const backup = process.argv[2] ? path.resolve(process.argv[2]) : '';
if (!backup || !fs.existsSync(backup)) {
  console.error('Usage: node scripts/restore-db.mjs path/to/study-backup.db');
  process.exit(1);
}

const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.resolve('data');
fs.mkdirSync(dataDir, { recursive: true });
const target = path.join(dataDir, 'study.db');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');

// Refuse while the server is running: restoring over a live database can
// destroy both the restored and the current data.
const pidFile = path.join(dataDir, 'server.pid');
if (fs.existsSync(pidFile)) {
  const pid = Number(fs.readFileSync(pidFile, 'utf8').trim());
  let alive = false;
  if (Number.isInteger(pid) && pid > 0) {
    try {
      process.kill(pid, 0);
      alive = true;
    } catch {
      alive = false;
    }
  }
  if (alive) {
    console.error(`Wthme server is running (pid ${pid}). Stop it first, then restore.`);
    process.exit(1);
  }
  fs.rmSync(pidFile, { force: true }); // stale pid file from a crash
}

function vacuumInto(sourcePath, destPath) {
  const source = new DatabaseSync(sourcePath, { readOnly: true });
  try {
    // VACUUM INTO writes a consistent standalone copy, including any
    // committed rows that still live only in the WAL.
    source.prepare('VACUUM INTO ?').run(destPath);
  } finally {
    source.close();
  }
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

if (fs.existsSync(target)) {
  const safetyCopy = path.join(dataDir, `study-before-restore-${stamp}.db`);
  vacuumInto(target, safetyCopy);
  console.log(`Current database kept at ${safetyCopy}`);
}

// Build the restored database beside the target, then rename it into place
// so a crash mid-copy can never leave a half-written study.db.
const tempTarget = path.join(dataDir, `.study-restore-${stamp}.tmp.db`);
vacuumInto(backup, tempTarget);
const fd = fs.openSync(tempTarget, 'r');
try {
  fs.fsyncSync(fd);
} finally {
  fs.closeSync(fd);
}
for (const suffix of ['-wal', '-shm']) fs.rmSync(`${target}${suffix}`, { force: true });
fs.renameSync(tempTarget, target);
console.log(`Restored ${backup} to ${target}`);
console.log('Start Wthme again and check /api/ready.');
