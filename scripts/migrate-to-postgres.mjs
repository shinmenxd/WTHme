// Copy an existing SQLite database into Postgres (Neon).
//
// Usage:
//   DATABASE_URL=postgres://... node scripts/migrate-to-postgres.mjs [--from path/to/study.db] [--dry-run]
//
// Run it once before switching the hosted server to DATABASE_URL. It is
// safe to re-run: rows that already exist in Postgres are skipped
// (ON CONFLICT DO NOTHING), ids are preserved, identity sequences are
// reset past the copied ids, and per-table counts are verified at the
// end. It never prints the connection string.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

// Foreign-key-safe copy order.
const TABLES = [
  'users',
  'rooms',
  'tasks',
  'activities',
  'sessions',
  'focus_sessions',
  'room_members',
  'room_invites',
  'room_timer_participants',
  'messages',
  'user_blocks',
  'friendships',
  'reports',
  'moderation_log',
  'tracker_events',
  'account_confirmations',
];
const ID_TABLES = TABLES.filter(
  (table) =>
    !['sessions', 'room_members', 'room_timer_participants', 'user_blocks', 'account_confirmations'].includes(table),
);

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const fromIndex = args.indexOf('--from');
const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.resolve('data');
const sourcePath =
  fromIndex >= 0 && args[fromIndex + 1] ? path.resolve(args[fromIndex + 1]) : path.join(dataDir, 'study.db');

if (!fs.existsSync(sourcePath)) {
  console.error(`No SQLite database found at ${sourcePath}`);
  process.exit(1);
}
if (!process.env.DATABASE_URL && !dryRun) {
  console.error('DATABASE_URL is not set. Set it to the Neon pooled connection string and re-run.');
  process.exit(1);
}

const source = new DatabaseSync(sourcePath, { readOnly: true });
const sourceTables = new Set(
  source
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all()
    .map((row) => row.name),
);

const plan = [];
for (const table of TABLES) {
  if (!sourceTables.has(table)) continue;
  const columns = source
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .map((row) => row.name);
  const count = Number(source.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count);
  plan.push({ table, columns, count });
}

console.log(`Source: ${sourcePath}`);
for (const item of plan) console.log(`  ${item.table}: ${item.count} rows`);

if (dryRun) {
  console.log('Dry run only — nothing was written. Remove --dry-run to copy.');
  source.close();
  process.exit(0);
}

// Importing the store with DATABASE_URL set creates/migrates the Postgres
// schema exactly as the server would on first start.
const store = await import('../server/db.js');
if (!store.isPostgres) {
  console.error('DATABASE_URL did not select Postgres; refusing to copy.');
  process.exit(1);
}
const pg = (await import('pg')).default;
const url = new URL(process.env.DATABASE_URL);
const sslMode = url.searchParams.get('sslmode') || '';
url.searchParams.delete('sslmode');
const client = new pg.Client({
  connectionString: url.toString(),
  ssl:
    sslMode === 'disable' || ['localhost', '127.0.0.1', '::1'].includes(url.hostname)
      ? false
      : { rejectUnauthorized: sslMode === 'verify-full' || sslMode === 'verify-ca' },
});
await client.connect();

try {
  // A brand-new Postgres database gets a seeded Study Hall room on first
  // server start. If that is all that is there, clear it so the copied
  // rooms keep their original ids.
  const existingUsers = Number((await client.query('SELECT COUNT(*) AS count FROM users')).rows[0].count);
  if (existingUsers === 0) {
    await client.query('DELETE FROM rooms');
  }

  await client.query('BEGIN');
  for (const { table, columns } of plan) {
    const targetColumns = new Set(
      (
        await client.query(
          'SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1',
          [table],
        )
      ).rows.map((row) => row.column_name),
    );
    const shared = columns.filter((column) => targetColumns.has(column));
    const rows = source.prepare(`SELECT ${shared.join(', ')} FROM ${table}`).all();
    const placeholders = shared.map((_, index) => `$${index + 1}`).join(', ');
    const insert = `INSERT INTO ${table} (${shared.join(', ')}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`;
    let inserted = 0;
    for (const row of rows) {
      const result = await client.query(insert, shared.map((column) => row[column] ?? null));
      inserted += result.rowCount ?? 0;
    }
    console.log(`  ${table}: copied ${inserted}/${rows.length} rows`);
  }
  for (const table of ID_TABLES) {
    if (!plan.some((item) => item.table === table)) continue;
    await client.query(
      `SELECT setval(pg_get_serial_sequence($1, 'id'), COALESCE((SELECT MAX(id) FROM ${table}), 1))`,
      [table],
    );
  }
  await client.query('COMMIT');
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  throw error;
}

// Verify: every source row count must be present in Postgres.
let ok = true;
for (const { table, count } of plan) {
  const target = Number((await client.query(`SELECT COUNT(*) AS count FROM ${table}`)).rows[0].count);
  const status = target >= count ? 'ok' : 'MISSING ROWS';
  if (target < count) ok = false;
  console.log(`  verify ${table}: source ${count}, postgres ${target} (${status})`);
}
await client.end();
await store.db.close();
source.close();
if (!ok) {
  console.error('Migration verification failed — do not switch DATABASE_URL yet.');
  process.exit(1);
}
console.log('Migration complete. The server can now start with DATABASE_URL set.');
