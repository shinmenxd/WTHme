import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { createClient, freePort, sleep, startServer, wsConnect } from './helpers.mjs';

const execFileAsync = promisify(execFile);

/**
 * Postgres mode, exercised against a real Postgres engine. Locally that
 * is PGlite (Postgres compiled to WASM) behind a socket server, so the
 * app talks the actual wire protocol through the pg driver — the same
 * path Neon uses. Set TEST_DATABASE_URL to run against a real server
 * (for example a Neon branch) instead.
 */
async function startPostgres() {
  if (process.env.TEST_DATABASE_URL) {
    return { url: process.env.TEST_DATABASE_URL, stop: async () => {} };
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const { PGLiteSocketServer } = await import('@electric-sql/pglite-socket');
  const db = new PGlite();
  await db.waitReady;
  const port = await freePort();
  const server = new PGLiteSocketServer({ db, port, host: '127.0.0.1', maxConnections: 20 });
  await server.start();
  return {
    url: `postgres://postgres@127.0.0.1:${port}/postgres`,
    stop: async () => {
      await server.stop().catch(() => {});
      await db.close().catch(() => {});
    },
  };
}

test('postgres: full app flow on DATABASE_URL', async () => {
  const pgServer = await startPostgres();
  const server = await startServer({ DATABASE_URL: pgServer.url });
  try {
    const alice = createClient(server.base);
    const bob = createClient(server.base);
    await alice.register('alice', 'Alice');
    await bob.register('bob', 'Bob');

    // Username uniqueness is case-insensitive, like SQLite COLLATE NOCASE.
    const dup = await createClient(server.base).post('/api/auth/register', {
      username: 'ALICE',
      displayName: 'Copy',
      password: 'testpass123',
    });
    assert.equal(dup.status, 409);

    const task = await alice.post('/api/tasks', { title: 'Postgres chapter' });
    assert.equal(task.status, 201);
    const session = await alice.post('/api/sessions', {
      durationSeconds: 1500,
      taskId: task.data.task.id,
      idempotencyKey: 'pg-test-1',
    });
    assert.equal(session.status, 201);
    const repeat = await alice.post('/api/sessions', {
      durationSeconds: 1500,
      taskId: task.data.task.id,
      idempotencyKey: 'pg-test-1',
    });
    assert.equal(repeat.data.session.inserted, false, 'idempotent session is not double-counted');

    const dashboard = await alice.get('/api/dashboard');
    assert.equal(dashboard.data.todayFocusSeconds, 1500);

    const leaderboard = await alice.get('/api/leaderboard?range=today');
    assert.equal(leaderboard.data.rows[0].username, 'alice');
    assert.equal(leaderboard.data.rows[0].focusSeconds, 1500);

    const room = await alice.post('/api/rooms', { name: 'PG Room', visibility: 'public' });
    assert.equal(room.status, 201);
    const roomId = room.data.room.id;
    assert.equal((await bob.post(`/api/rooms/${roomId}/join`, {})).status, 200);
    const wsBob = wsConnect(server.base, bob.cookie);
    await wsBob.opened();
    await wsBob.waitFor('hello');
    wsBob.send({ type: 'chat.send', roomId, body: 'hello from postgres' });
    await sleep(300);
    wsBob.close();
    const history = await alice.get(`/api/rooms/${roomId}/messages`);
    assert.ok(history.data.messages.some((item) => item.body === 'hello from postgres'));

    const activity = await alice.post('/api/activity', {
      kind: 'book',
      name: 'Database Systems',
      topic: 'Postgres',
      minutes: 10,
    });
    assert.equal(activity.status, 201);

    const share = await alice.post('/api/share', { currentPassword: 'testpass123' });
    assert.equal(share.status, 200);
    const publicShare = await createClient(server.base).get(`/api/public/share/${share.data.shareToken}`);
    assert.equal(publicShare.status, 200);
    assert.equal(publicShare.data.profile.username, 'alice');

    const exported = await alice.post('/api/account/export', { currentPassword: 'testpass123' });
    assert.equal(exported.status, 200);
    assert.equal(exported.data.counts.focusSessions, 1);
    assert.equal(exported.data.counts.learningEntries, 1);

    const health = await createClient(server.base).get('/api/health');
    assert.equal(health.status, 200);
  } catch (error) {
    console.error('server logs:', server.logs());
    throw error;
  } finally {
    await server.stop();
    await pgServer.stop();
  }
});

test('postgres: recorded learning time stays immutable (trigger)', async () => {
  const pgServer = await startPostgres();
  const server = await startServer({ DATABASE_URL: pgServer.url });
  try {
    const alice = createClient(server.base);
    await alice.register('carol', 'Carol');
    const activity = await alice.post('/api/activity', {
      kind: 'course',
      name: 'SQL',
      topic: 'Triggers',
      minutes: 5,
    });
    assert.equal(activity.status, 201);

    const pg = (await import('pg')).default;
    const client = new pg.Client({ connectionString: pgServer.url });
    await client.connect();
    try {
      await assert.rejects(
        client.query('UPDATE activities SET seconds = 9999 WHERE id = $1', [activity.data.entry.id]),
        /Recorded time cannot be changed/,
      );
    } finally {
      await client.end();
    }
  } finally {
    await server.stop();
    await pgServer.stop();
  }
});

test('postgres: sqlite migration script copies and verifies', async () => {
  // Seed a SQLite database through the normal local server first.
  const sqliteServer = await startServer();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wthme-migrate-'));
  const sqlitePath = path.join(dataDir, 'study.db');
  try {
    const dave = createClient(sqliteServer.base);
    await dave.register('dave', 'Dave');
    await dave.post('/api/tasks', { title: 'Migrate me' });
    await dave.post('/api/sessions', { durationSeconds: 900, idempotencyKey: 'mig-1' });
    fs.copyFileSync(sqliteServer.dbPath, sqlitePath);
    for (const suffix of ['-wal', '-shm']) {
      if (fs.existsSync(`${sqliteServer.dbPath}${suffix}`)) {
        fs.copyFileSync(`${sqliteServer.dbPath}${suffix}`, `${sqlitePath}${suffix}`);
      }
    }
  } finally {
    await sqliteServer.stop();
  }

  const pgServer = await startPostgres();
  try {
    const env = { ...process.env, DATABASE_URL: pgServer.url, DATA_DIR: dataDir };
    const dry = await execFileAsync(
      process.execPath,
      ['scripts/migrate-to-postgres.mjs', '--from', sqlitePath, '--dry-run'],
      { env },
    );
    assert.match(dry.stdout, /Dry run only/);

    const run = await execFileAsync(
      process.execPath,
      ['scripts/migrate-to-postgres.mjs', '--from', sqlitePath],
      { env },
    );
    assert.match(run.stdout, /Migration complete/);
    assert.match(run.stdout, /verify users: source 1, postgres 1 \(ok\)/);

    // Re-running is safe: existing rows are skipped, counts still verify.
    const again = await execFileAsync(
      process.execPath,
      ['scripts/migrate-to-postgres.mjs', '--from', sqlitePath],
      { env },
    );
    assert.match(again.stdout, /Migration complete/);

    // The migrated account can log in on Postgres with the same password.
    const server = await startServer({ DATABASE_URL: pgServer.url });
    try {
      const dave = createClient(server.base);
      const login = await dave.post('/api/auth/login', { username: 'dave', password: 'testpass123' });
      assert.equal(login.status, 200);
      const tasks = await dave.get('/api/tasks');
      assert.ok(tasks.data.tasks.some((task) => task.title === 'Migrate me'));
      const dashboard = await dave.get('/api/dashboard');
      assert.equal(dashboard.data.todayFocusSeconds, 900);
    } finally {
      await server.stop();
    }
  } finally {
    await pgServer.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
