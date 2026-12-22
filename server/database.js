import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Database adapter: one async interface over two engines.
 *
 * - No DATABASE_URL: local SQLite file, exactly as before. This is the
 *   desktop/offline mode and needs no account or network.
 * - DATABASE_URL set: Postgres (Neon in production). The hosted server
 *   uses this so every install shares one database.
 *
 * Callers write SQLite-style SQL with `?` placeholders; the Postgres side
 * translates placeholders to $1..$n and appends RETURNING id to inserts
 * into tables that have an id column, so `lastInsertRowid` and `changes`
 * mean the same thing on both engines. All values stay parameterised.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const DATABASE_URL = String(process.env.DATABASE_URL || '').trim();
export const isPostgres = DATABASE_URL.length > 0;
export const dialect = isPostgres ? 'postgres' : 'sqlite';

// Tables whose primary key is an autoincrement/identity `id`.
const ID_TABLES = new Set([
  'users',
  'activities',
  'tasks',
  'focus_sessions',
  'rooms',
  'room_invites',
  'messages',
  'friendships',
  'reports',
  'moderation_log',
  'tracker_events',
]);

/** Serialises work; re-entrant for the holder (used by SQLite transactions). */
class Mutex {
  constructor() {
    this.chain = Promise.resolve();
    this.holder = new AsyncLocalStorage();
  }

  run(work) {
    if (this.holder.getStore()) return work();
    const task = this.chain.then(() => this.holder.run(true, work));
    this.chain = task.catch(() => {});
    return task;
  }
}

class SqliteDatabase {
  constructor() {
    this.dialect = 'sqlite';
    this.mutex = new Mutex();
    this.ready = this.open();
  }

  async open() {
    const { DatabaseSync } = await import('node:sqlite');
    const dataDir = process.env.DATA_DIR
      ? path.resolve(process.env.DATA_DIR)
      : path.join(__dirname, '..', 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    this.dataDir = dataDir;
    this.raw = new DatabaseSync(path.join(dataDir, 'study.db'));
    this.raw.exec('PRAGMA journal_mode = WAL;');
    this.raw.exec('PRAGMA foreign_keys = ON;');
    // Wait briefly for a concurrent writer instead of failing instantly
    // with "database is locked" (tracker ingest + web requests share one file).
    this.raw.exec('PRAGMA busy_timeout = 5000;');
    this.raw.exec('PRAGMA synchronous = NORMAL;');
  }

  prepare(sql) {
    return {
      get: async (...params) => {
        await this.ready;
        return this.mutex.run(() => this.raw.prepare(sql).get(...params));
      },
      all: async (...params) => {
        await this.ready;
        return this.mutex.run(() => this.raw.prepare(sql).all(...params));
      },
      run: async (...params) => {
        await this.ready;
        return this.mutex.run(() => {
          const info = this.raw.prepare(sql).run(...params);
          return {
            changes: Number(info.changes),
            lastInsertRowid: Number(info.lastInsertRowid),
          };
        });
      },
    };
  }

  async exec(sql) {
    await this.ready;
    return this.mutex.run(() => this.raw.exec(sql));
  }

  async columns(table) {
    await this.ready;
    return this.mutex.run(() =>
      this.raw.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name),
    );
  }

  /**
   * Multi-write work atomically. The mutex is held for the whole
   * transaction so another request's queries cannot slip inside it now
   * that callers await between statements; nested calls join the outer
   * transaction.
   */
  async transaction(work) {
    await this.ready;
    return this.mutex.run(async () => {
      this.raw.exec('BEGIN IMMEDIATE');
      try {
        const result = await work();
        this.raw.exec('COMMIT');
        return result;
      } catch (error) {
        try {
          this.raw.exec('ROLLBACK');
        } catch {
          // Already rolled back.
        }
        throw error;
      }
    });
  }

  async ping() {
    await this.ready;
    return this.mutex.run(() => {
      this.raw.prepare('SELECT 1 AS ok').get();
      return true;
    });
  }

  async close() {
    await this.ready;
    this.raw.close();
  }
}

/** `?` placeholders to Postgres $1..$n. Our SQL never embeds ? in literals. */
export function translatePlaceholders(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${(index += 1)}`);
}

export function withReturningId(sql) {
  const match = /^\s*INSERT\s+INTO\s+([a-z_]+)/i.exec(sql);
  if (!match || !ID_TABLES.has(match[1].toLowerCase())) return sql;
  if (/\bRETURNING\b/i.test(sql)) return sql;
  return `${sql.replace(/;\s*$/, '')} RETURNING id`;
}

const TRANSIENT_PG_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EPIPE',
  '57P03', // cannot_connect_now: compute is waking up (Neon scale-to-zero)
  '08006', // connection_failure
  '08001', // sqlclient_unable_to_establish_sqlconnection
]);

class PostgresDatabase {
  constructor(connectionString) {
    this.dialect = 'postgres';
    this.connectionString = connectionString;
    this.txClient = new AsyncLocalStorage();
    this.ready = this.open();
  }

  async open() {
    const pg = (await import('pg')).default;
    // COUNT/SUM and BIGINT epoch columns come back as strings by default;
    // the app treats them as numbers everywhere (SQLite did the same).
    pg.types.setTypeParser(20, (value) => Number(value)); // int8
    pg.types.setTypeParser(1700, (value) => Number(value)); // numeric

    const url = new URL(this.connectionString);
    const sslMode = url.searchParams.get('sslmode') || process.env.PGSSLMODE || '';
    url.searchParams.delete('sslmode');
    let ssl;
    if (sslMode === 'disable') ssl = false;
    else if (sslMode === 'verify-ca' || sslMode === 'verify-full') ssl = { rejectUnauthorized: true };
    else if (sslMode === 'require' || sslMode === 'prefer') ssl = { rejectUnauthorized: false };
    else if (!['localhost', '127.0.0.1', '::1'].includes(url.hostname)) {
      // Hosted Postgres (Neon) requires TLS even if the URL forgot sslmode.
      ssl = { rejectUnauthorized: false };
    }

    this.pool = new pg.Pool({
      connectionString: url.toString(),
      ssl,
      // Neon pooled endpoint + a modest pool: one server process, and the
      // compute may scale to zero when idle, so do not hold it awake.
      max: Math.max(1, Number(process.env.DATABASE_POOL_MAX) || 10),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 15_000,
      allowExitOnIdle: true,
    });
    this.pool.on('error', () => {
      // Idle-client errors (compute scaled to zero) must not crash the
      // server; the next query reconnects.
    });
  }

  async query(sql, params = []) {
    await this.ready;
    const client = this.txClient.getStore();
    const text = translatePlaceholders(sql);
    if (client) return client.query(text, params);
    // Outside a transaction, retry brief connection failures: a Neon
    // compute waking from scale-to-zero can refuse the first attempt.
    let lastError;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        return await this.pool.query(text, params);
      } catch (error) {
        lastError = error;
        if (!TRANSIENT_PG_CODES.has(error?.code) || attempt === 3) throw error;
        await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
      }
    }
    throw lastError;
  }

  prepare(sql) {
    return {
      get: async (...params) => {
        const result = await this.query(sql, params);
        return result.rows[0];
      },
      all: async (...params) => {
        const result = await this.query(sql, params);
        return result.rows;
      },
      run: async (...params) => {
        const result = await this.query(withReturningId(sql), params);
        return {
          changes: result.rowCount ?? 0,
          lastInsertRowid: result.rows[0]?.id == null ? 0 : Number(result.rows[0].id),
        };
      },
    };
  }

  async exec(sql) {
    await this.ready;
    const client = this.txClient.getStore();
    if (client) return client.query(sql);
    return this.pool.query(sql);
  }

  async columns(table) {
    const result = await this.query(
      'SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ?',
      [table],
    );
    return result.rows.map((row) => row.column_name);
  }

  async transaction(work) {
    await this.ready;
    if (this.txClient.getStore()) return work();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await this.txClient.run(client, work);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Connection already gone; Postgres rolls back on disconnect.
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async ping() {
    await this.query('SELECT 1 AS ok');
    return true;
  }

  async close() {
    await this.ready;
    await this.pool.end();
  }
}

export const db = isPostgres ? new PostgresDatabase(DATABASE_URL) : new SqliteDatabase();

export function transaction(work) {
  return db.transaction(work);
}
