// Writes a consistent SQLite backup, checks it, prunes old local copies and
// optionally uploads it to S3-compatible storage with the AWS CLI.
// Usage: node scripts/backup-db.mjs [backup-folder]
import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

if (process.env.DATABASE_URL) {
  console.error('DATABASE_URL is set: the hosted database is Postgres. Use Neon backups/branches instead of the SQLite scripts.');
  process.exit(1);
}


const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.resolve('data');
const source = path.join(dataDir, 'study.db');
if (!fs.existsSync(source)) {
  console.error(`No database found at ${source}`);
  process.exit(1);
}

const backupDir = process.argv[2] ? path.resolve(process.argv[2]) : path.join(dataDir, 'backups');
fs.mkdirSync(backupDir, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const target = path.join(backupDir, `study-${stamp}.db`);

const db = new DatabaseSync(source);
try {
  db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
} finally {
  db.close();
}

const check = new DatabaseSync(target, { readOnly: true });
try {
  const result = check.prepare('PRAGMA integrity_check').get();
  const value = Object.values(result)[0];
  if (value !== 'ok') throw new Error(`Backup integrity check failed: ${value}`);
} finally {
  check.close();
}

const keep = Math.max(1, Number(process.env.BACKUP_KEEP) || 14);
const backups = fs
  .readdirSync(backupDir)
  .filter((name) => /^study-.*\.db$/.test(name))
  .map((name) => ({ name, full: path.join(backupDir, name), mtime: fs.statSync(path.join(backupDir, name)).mtimeMs }))
  .sort((a, b) => b.mtime - a.mtime);
for (const old of backups.slice(keep)) fs.rmSync(old.full, { force: true });

const sizeKb = Math.round(fs.statSync(target).size / 1024);
console.log(`Backup written: ${target} (${sizeKb} KB)`);

const s3Uri = String(process.env.BACKUP_S3_URI || '').trim();
if (s3Uri) {
  const destination = `${s3Uri.replace(/\/?$/, '/')}${path.basename(target)}`;
  execFileSync('aws', ['s3', 'cp', target, destination], { stdio: 'inherit' });
  console.log(`Backup uploaded: ${destination}`);
}
