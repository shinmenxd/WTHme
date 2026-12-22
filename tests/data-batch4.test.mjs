import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { after, before } from 'node:test';
import { createClient, sleep, startServer, wsConnect, ROOT } from './helpers.mjs';

// Batch 4: data integrity (QA verify C1-C5 + leaderboard/backdating caps).
let srv;
let alice;
let bob;
let carol;
let aliceId;
let bobId;
let carolId;
let roomId;

function openDb() {
  return new DatabaseSync(srv.dbPath);
}

before(async () => {
  srv = await startServer();
  alice = createClient(srv.base);
  bob = createClient(srv.base);
  carol = createClient(srv.base);
  aliceId = (await alice.register('alice4', 'Alice')).id;
  bobId = (await bob.register('bob4', 'Bob')).id;
  carolId = (await carol.register('carol4', 'Carol')).id;
  roomId = (await alice.post('/api/rooms', { name: 'Batch Four Club' })).data.room.id;
  await bob.post(`/api/rooms/${roomId}/join`, {});
  await carol.post(`/api/rooms/${roomId}/join`, {});
});

after(async () => {
  await srv?.stop();
});

test('room timer credits only actual presence, capped at the scheduled end', async () => {
  const aliceWs = wsConnect(srv.base, alice.cookie);
  const bobWs = wsConnect(srv.base, bob.cookie);
  const carolWs = wsConnect(srv.base, carol.cookie);
  await Promise.all([aliceWs.opened(), bobWs.opened(), carolWs.opened()]);
  for (const ws of [aliceWs, bobWs, carolWs]) ws.send({ type: 'room.join', roomId });
  await aliceWs.waitFor((msg) => msg.type === 'room.state' && msg.room.id === roomId);
  aliceWs.send({ type: 'room.timer', roomId, action: 'start' });
  await aliceWs.waitFor(
    (msg) => msg.type === 'room.state' && msg.room.timer.status === 'running',
  );

  // Simulate: 25-minute round, server down for 3 hours past the end.
  // Alice present throughout, Bob joined 1 minute before the end,
  // Carol left after 5 minutes (closed segment).
  const db = openDb();
  db.prepare('UPDATE rooms SET timer_started_at = ? WHERE id = ?').run(
    Date.now() - 3 * 60 * 60 * 1000,
    roomId,
  );
  db.prepare(
    'UPDATE room_timer_participants SET segment_started_elapsed_ms = ? WHERE user_id = ?',
  ).run(24 * 60 * 1000, bobId);
  db.prepare(
    'UPDATE room_timer_participants SET present_ms = ?, segment_started_elapsed_ms = NULL WHERE user_id = ?',
  ).run(5 * 60 * 1000, carolId);
  db.close();

  // The 2s timer tick finalizes the overdue round.
  let rows = [];
  for (let i = 0; i < 30; i += 1) {
    await sleep(200);
    const check = openDb();
    rows = check
      .prepare('SELECT user_id, duration_seconds FROM focus_sessions WHERE room_id = ?')
      .all(roomId);
    check.close();
    if (rows.length >= 3) break;
  }
  const byUser = new Map(rows.map((row) => [Number(row.user_id), Number(row.duration_seconds)]));
  assert.equal(byUser.get(aliceId), 1500, 'full round, downtime not credited');
  assert.equal(byUser.get(bobId), 60, 'late joiner gets only the overlap');
  assert.equal(byUser.get(carolId), 300, 'early leaver keeps only time present');

  aliceWs.close();
  bobWs.close();
  carolWs.close();
});

test('duplicate session POST with the same idempotency key counts once', async () => {
  const body = { durationSeconds: 1500, taskId: null, idempotencyKey: 'personal:test-key-1234' };
  const first = await alice.post('/api/sessions', body);
  const second = await alice.post('/api/sessions', body);
  assert.equal(first.status, 201);
  assert.equal(second.status, 200);
  assert.equal(second.data.session.id, first.data.session.id);
  const db = openDb();
  const count = db
    .prepare('SELECT COUNT(*) AS n FROM focus_sessions WHERE user_id = ? AND idem_key = ?')
    .get(aliceId, 'personal:test-key-1234').n;
  db.close();
  assert.equal(Number(count), 1);
});

test('tracker middle-overlap trim keeps both surviving segments consistent', async () => {
  // Seed a PC event 00:00-01:00 with its activity, then report extension
  // time for the middle 20 minutes through the real ingest endpoint.
  const db = openDb();
  const now = Date.now();
  const start = now - 60 * 60 * 1000;
  const day = new Date(start).toISOString().slice(0, 10);
  const activity = db
    .prepare(
      `INSERT INTO activities (user_id, kind, name, topic, seconds, day, source, created_at)
       VALUES (?, 'website', 'example.com', 'example.com', 3600, ?, 'tracker', ?)`,
    )
    .run(bobId, day, new Date().toISOString());
  db.prepare(
    `INSERT INTO tracker_events (user_id, activity_id, source, name, started_at, ended_at, seconds, id_key, created_at)
     VALUES (?, ?, 'pc', 'example.com', ?, ?, 3600, 'pc-seed-1', ?)`,
  ).run(bobId, Number(activity.lastInsertRowid), start, start + 3600_000, new Date().toISOString());
  db.close();

  await bob.patch('/api/account/privacy', { autoTracking: true });
  const tokenRes = await bob.post('/api/tracker/token', { currentPassword: 'testpass123' });
  const token = tokenRes.data.trackerToken;
  assert.ok(token, JSON.stringify(tokenRes.data));

  const midStart = start + 20 * 60 * 1000;
  const ingest = await fetch(`${srv.base}/api/tracker/activity`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      entries: [
        {
          site: 'example.com',
          seconds: 1200,
          startedAt: new Date(midStart).toISOString(),
          id: 'ext-mid-1',
        },
      ],
    }),
  });
  assert.equal(ingest.status, 200);

  const check = openDb();
  const pcEvents = check
    .prepare("SELECT * FROM tracker_events WHERE user_id = ? AND source = 'pc' ORDER BY started_at")
    .all(bobId);
  assert.equal(pcEvents.length, 2, 'both surviving segments kept');
  for (const event of pcEvents) {
    assert.equal(
      Number(event.seconds),
      Math.round((Number(event.ended_at) - Number(event.started_at)) / 1000),
      'window matches seconds',
    );
  }
  assert.equal(pcEvents.reduce((sum, e) => sum + Number(e.seconds), 0), 2400);
  const pcActivitySeconds = check
    .prepare(
      "SELECT COALESCE(SUM(seconds),0) AS s FROM activities WHERE user_id = ? AND source = 'tracker' AND name = 'example.com'",
    )
    .get(bobId).s;
  // 2400 surviving PC + 1200 extension = the original hour, no double count.
  assert.equal(Number(pcActivitySeconds), 3600);
  check.close();
});

test('delete all auto entries also removes tracker events', async () => {
  const res = await bob.del('/api/activity/auto');
  assert.equal(res.status, 200);
  const db = openDb();
  const events = db
    .prepare('SELECT COUNT(*) AS n FROM tracker_events WHERE user_id = ?')
    .get(bobId).n;
  const activities = db
    .prepare("SELECT COUNT(*) AS n FROM activities WHERE user_id = ? AND source = 'tracker'")
    .get(bobId).n;
  db.close();
  assert.equal(Number(events), 0);
  assert.equal(Number(activities), 0);
});

test('export contains every learning entry, never silently truncated', async () => {
  const db = openDb();
  const insert = db.prepare(
    `INSERT INTO activities (user_id, kind, name, topic, seconds, day, source, created_at)
     VALUES (?, 'tool', 'ExportTool', 'topic', 60, '2026-12-01', 'manual', ?)`,
  );
  for (let i = 0; i < 211; i += 1) insert.run(carolId, new Date().toISOString());
  db.close();

  const res = await carol.post('/api/account/export', { currentPassword: 'testpass123' });
  assert.equal(res.status, 200, JSON.stringify(res.data).slice(0, 200));
  assert.equal(res.data.truncated, false);
  assert.ok(res.data.learningEntries.length >= 211, `got ${res.data.learningEntries.length}`);
  assert.equal(res.data.counts.learningEntries, res.data.learningEntries.length);
});

test('future-dated sessions do not count on the leaderboard or summary', async () => {
  const db = openDb();
  db.prepare(
    `INSERT INTO focus_sessions (user_id, duration_minutes, duration_seconds, ended_at, day)
     VALUES (?, 60, 3600, ?, '2999-01-01')`,
  ).run(carolId, new Date().toISOString());
  db.prepare(
    `INSERT INTO activities (user_id, kind, name, topic, seconds, day, source, created_at)
     VALUES (?, 'tool', 'FutureTool', 'topic', 3600, '2999-01-01', 'manual', ?)`,
  ).run(carolId, new Date().toISOString());
  db.close();

  const board = await carol.get('/api/leaderboard?range=today');
  const me = board.data.rows.find((row) => row.userId === carolId);
  assert.ok(me.focusSeconds <= 300, `future row excluded, got ${me.focusSeconds}`);
  const summary = await carol.get('/api/activity/summary?range=week');
  assert.ok(
    !summary.data.byName.some((entry) => entry.name === 'FutureTool'),
    'future activity excluded from summary',
  );
});

test('manual backdating is capped and one day cannot exceed 24 hours', async () => {
  // Fresh user: the 24h cap now spans focus + learning log, and Alice
  // already has focus time credited today from earlier tests.
  const dave = createClient(srv.base);
  await dave.register('dave4', 'Dave');
  const ancient = await dave.post('/api/activity', {
    kind: 'tool',
    name: 'OldTool',
    topic: 'topic',
    minutes: 60,
    day: '0001-01-01',
  });
  assert.equal(ancient.status, 400);

  const today = new Date().toISOString().slice(0, 10);
  const first = await dave.post('/api/activity', {
    kind: 'tool',
    name: 'BigDay',
    topic: 'topic',
    minutes: 12 * 60,
    day: today,
  });
  assert.equal(first.status, 201, JSON.stringify(first.data));
  const second = await dave.post('/api/activity', {
    kind: 'tool',
    name: 'BigDay',
    topic: 'topic',
    minutes: 12 * 60,
    day: today,
  });
  assert.equal(second.status, 201, JSON.stringify(second.data));
  const third = await dave.post('/api/activity', {
    kind: 'tool',
    name: 'BigDay',
    topic: 'topic',
    minutes: 60,
    day: today,
  });
  assert.equal(third.status, 400, 'over 24h on one day rejected');
});

test('restore refuses while the server is running and keeps WAL rows', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wthme-restore-'));
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(dataDir, { recursive: true });

  // A backup database with the tables the script checks for.
  const backupPath = path.join(dir, 'backup.db');
  const backup = new DatabaseSync(backupPath);
  backup.exec(
    'CREATE TABLE users (id INTEGER); CREATE TABLE rooms (id INTEGER); CREATE TABLE activities (id INTEGER);',
  );
  backup.prepare('INSERT INTO users VALUES (1)').run();
  backup.close();

  // Current database in WAL mode with a committed row still only in the WAL.
  const targetPath = path.join(dataDir, 'study.db');
  const current = new DatabaseSync(targetPath);
  current.exec('PRAGMA journal_mode = WAL;');
  current.exec(
    'CREATE TABLE users (id INTEGER); CREATE TABLE rooms (id INTEGER); CREATE TABLE activities (id INTEGER);',
  );
  current.prepare('INSERT INTO users VALUES (41)').run();
  current.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  current.prepare('INSERT INTO users VALUES (42)').run(); // lives in WAL
  // Keep the connection open so the WAL row is not checkpointed away.

  const env = { ...process.env, DATA_DIR: dataDir };
  const script = path.join(ROOT, 'scripts/restore-db.mjs');

  // Server "running": pid file with a live pid.
  fs.writeFileSync(path.join(dataDir, 'server.pid'), String(process.pid));
  const refused = spawnSync(process.execPath, [script, backupPath], { env, encoding: 'utf8' });
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /server is running/i);

  fs.rmSync(path.join(dataDir, 'server.pid'));
  // Server stopped: no process may hold the database open any more
  // (the restore guard refuses while anyone does). Closing checkpoints
  // the WAL, so row 42 must still reach the safety copy.
  current.close();
  const restored = spawnSync(process.execPath, [script, backupPath], { env, encoding: 'utf8' });
  assert.equal(restored.status, 0, restored.stderr);

  // Safety copy must contain the WAL-only row 42.
  const safety = fs
    .readdirSync(dataDir)
    .find((name) => name.startsWith('study-before-restore-'));
  assert.ok(safety, 'safety copy exists');
  const safetyDb = new DatabaseSync(path.join(dataDir, safety), { readOnly: true });
  const ids = safetyDb
    .prepare('SELECT id FROM users ORDER BY id')
    .all()
    .map((row) => Number(row.id));
  safetyDb.close();
  assert.deepEqual(ids, [41, 42]);

  const restoredDb = new DatabaseSync(targetPath, { readOnly: true });
  const restoredIds = restoredDb
    .prepare('SELECT id FROM users ORDER BY id')
    .all()
    .map((row) => Number(row.id));
  restoredDb.close();
  assert.deepEqual(restoredIds, [1]);

  fs.rmSync(dir, { recursive: true, force: true });
});
