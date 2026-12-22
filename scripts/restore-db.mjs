// Restores a Wthme SQLite backup after checking it.
// Stop the Wthme server first — this script refuses to run while it is up.
// Usage: node scripts/restore-db.mjs path/to/study-backup.db
import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

if (process.env.DATABASE_URL) {
  console.error('DATABASE_URL is set: the hosted database is Postgres. Use Neon backups/branches instead of the SQLite scripts.');
  process.exit(1);
}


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

// The pid file alone is not proof: it can be deleted or corrupted while
// the server runs. Layered checks, any one of which refuses the restore:
// a fresh server heartbeat, another process holding the database files
// open, or SQLite refusing an exclusive lock.
const heartbeatFile = path.join(dataDir, 'server.heartbeat');
if (fs.existsSync(heartbeatFile)) {
  const written = Number(fs.readFileSync(heartbeatFile, 'utf8').trim());
  const mtimeAge = Date.now() - fs.statSync(heartbeatFile).mtimeMs;
  const contentAge = Number.isFinite(written) ? Date.now() - written : Infinity;
  if (mtimeAge < 20_000 || contentAge < 20_000) {
    console.error('Wthme server appears to be running (fresh heartbeat). Stop it first, then restore.');
    process.exit(1);
  }
  fs.rmSync(heartbeatFile, { force: true }); // stale heartbeat from a crash
}

function processHoldingDatabase() {
  const watched = new Set([target, `${target}-wal`, `${target}-shm`].map((file) => path.resolve(file)));
  if (process.platform === 'linux') {
    let pids;
    try {
      pids = fs.readdirSync('/proc').filter((name) => /^\d+$/.test(name));
    } catch {
      return null;
    }
    for (const pid of pids) {
      if (Number(pid) === process.pid) continue;
      let fds;
      try {
        fds = fs.readdirSync(`/proc/${pid}/fd`);
      } catch {
        continue; // Other users' processes; heartbeat/lock checks still apply.
      }
      for (const fd of fds) {
        try {
          if (watched.has(fs.readlinkSync(`/proc/${pid}/fd/${fd}`))) return Number(pid);
        } catch {
          // fd closed mid-scan.
        }
      }
    }
    return null;
  }
  if (process.platform === 'darwin') {
    try {
      const out = execFileSync('lsof', ['-t', target], { encoding: 'utf8' }).trim();
      const pid = Number(out.split('\n')[0]);
      return Number.isInteger(pid) && pid !== process.pid ? pid : null;
    } catch {
      return null; // lsof missing or nothing holding the file.
    }
  }
  return null;
}

if (fs.existsSync(target)) {
  const holder = processHoldingDatabase();
  if (holder) {
    console.error(`Another process (pid ${holder}) has the database open. Stop the Wthme server first, then restore.`);
    process.exit(1);
  }
  // Last line of defence: if SQLite cannot take an exclusive lock right
  // now, someone is actively using the database.
  const probe = new DatabaseSync(target);
  try {
    probe.exec('PRAGMA busy_timeout = 0;');
    probe.exec('BEGIN EXCLUSIVE');
    probe.exec('ROLLBACK');
  } catch {
    console.error('The database is locked by a running process. Stop the Wthme server first, then restore.');
    process.exit(1);
  } finally {
    probe.close();
  }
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
} catch (err) {
  if (err?.code !== 'EPERM') throw err;
} finally {
  fs.closeSync(fd);
}
for (const suffix of ['-wal', '-shm']) fs.rmSync(`${target}${suffix}`, { force: true });
fs.renameSync(tempTarget, target);
console.log(`Restored ${backup} to ${target}`);
console.log('Start Wthme again and check /api/ready.');
