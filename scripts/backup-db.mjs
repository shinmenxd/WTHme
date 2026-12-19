// Writes a safe, consistent copy of the SQLite database using VACUUM INTO.
// Usage: node scripts/backup-db.mjs [backup-folder]
// The database folder comes from DATA_DIR (default: ./data).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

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

const sizeKb = Math.round(fs.statSync(target).size / 1024);
console.log(`Backup written: ${target} (${sizeKb} KB)`);
