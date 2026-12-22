import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createClient, startServer, wsConnect, sleep } from './helpers.mjs';

let srv;
let owner;
let mod;
let outsider;
let anon;
let ownerUser;
let modUser;
let outsiderUser;

before(async () => {
  srv = await startServer();
  owner = createClient(srv.base);
  mod = createClient(srv.base);
  outsider = createClient(srv.base);
  anon = createClient(srv.base);
  ownerUser = await owner.register('b5owner', 'Owner');
  modUser = await mod.register('b5mod', 'Mod');
  outsiderUser = await outsider.register('b5outsider', 'Outsider');
});

after(async () => {
  await srv?.stop();
});

test('share link is hashed at rest, expires, and is shown only once', async () => {
  const created = await owner.post('/api/share', { currentPassword: 'testpass123' });
  assert.equal(created.status, 200);
  const token = created.data.shareToken;
  assert.ok(token);
  assert.equal(created.data.shareEnabled, true);
  assert.ok(created.data.shareExpiresAt > Date.now());

  const info = await owner.get('/api/share');
  assert.equal(info.data.shareToken, null);
  assert.equal(info.data.shareEnabled, true);
  assert.ok(!JSON.stringify(info.data).includes(token));

  const db = new DatabaseSync(srv.dbPath, { readOnly: true });
  const row = await db
    .prepare('SELECT share_token, share_token_hash, share_token_expires_at FROM users WHERE id = ?')
    .get(ownerUser.id);
  db.close();
  assert.equal(row.share_token, null);
  assert.equal(row.share_token_hash, crypto.createHash('sha256').update(token).digest('hex'));
  assert.ok(Number(row.share_token_expires_at) > Date.now());

  assert.equal((await anon.get(`/api/public/share/${token}`)).status, 200);
});

test('tracker extension origin is allowed on the tracker route only', async () => {
  await owner.patch('/api/account/privacy', { autoTracking: true });
  const share = await owner.post('/api/share', { currentPassword: 'testpass123' });
  const token = share.data.trackerToken;
  assert.ok(token);

  const fromExtension = await anon.post(
    '/api/tracker/activity',
    { entries: [] },
    { Authorization: `Bearer ${token}`, Origin: 'chrome-extension://abcdefghijklmnop' },
  );
  assert.equal(fromExtension.status, 200);

  // Token auth is still required.
  const noToken = await anon.post(
    '/api/tracker/activity',
    { entries: [] },
    { Origin: 'chrome-extension://abcdefghijklmnop' },
  );
  assert.equal(noToken.status, 401);

  // A normal cross-site origin is still blocked, and the extension
  // exception does not leak to other routes.
  const evil = await anon.post(
    '/api/tracker/activity',
    { entries: [] },
    { Authorization: `Bearer ${token}`, Origin: 'https://evil.example' },
  );
  assert.equal(evil.status, 403);
  const otherRoute = await owner.post(
    '/api/rooms',
    { name: 'Nope' },
    { Origin: 'chrome-extension://abcdefghijklmnop' },
  );
  assert.equal(otherRoute.status, 403);
});

test('moderator cannot make a private room public or ban non-members; unban grants no membership', async () => {
  const created = await owner.post('/api/rooms', { name: 'B5 Private', visibility: 'private' });
  assert.equal(created.status, 201);
  const roomId = created.data.room.id;

  const invite = await owner.post(`/api/rooms/${roomId}/invites`, { expiresInHours: 1 });
  assert.equal(invite.status, 201);
  const accepted = await mod.post(`/api/invites/${invite.data.token}/accept`, {});
  assert.equal(accepted.status, 200);
  const promoted = await owner.patch(`/api/rooms/${roomId}/members/${modUser.id}`, {
    role: 'moderator',
  });
  assert.equal(promoted.status, 200);

  const flip = await mod.patch(`/api/rooms/${roomId}`, { visibility: 'public' });
  assert.equal(flip.status, 403);

  const modBan = await mod.post(`/api/rooms/${roomId}/members/${outsiderUser.id}/ban`, {
    banned: true,
  });
  assert.equal(modBan.status, 403);

  const ownerBan = await owner.post(`/api/rooms/${roomId}/members/${outsiderUser.id}/ban`, {
    banned: true,
  });
  assert.equal(ownerBan.status, 200);
  const unban = await owner.post(`/api/rooms/${roomId}/members/${outsiderUser.id}/ban`, {
    banned: false,
  });
  assert.equal(unban.status, 200);
  assert.equal(unban.data.membership.removed, true);

  // Still not a member: the private room stays closed to them.
  const peek = await outsider.get(`/api/rooms/${roomId}`);
  assert.ok(peek.status === 403 || peek.status === 404 || peek.data.room?.isMember === false);
  const messages = await outsider.get(`/api/rooms/${roomId}/messages`);
  assert.ok(messages.status === 403 || messages.status === 404);
});

test('failed register validation does not burn the rate limit', async () => {
  for (let i = 0; i < 15; i += 1) {
    const bad = await anon.post('/api/auth/register', {
      username: `bad${i}`,
      displayName: 'Bad',
      password: 'short',
    });
    assert.equal(bad.status, 400);
  }
  const fresh = createClient(srv.base);
  const ok = await fresh.post('/api/auth/register', {
    username: 'b5fresh',
    displayName: 'Fresh',
    password: 'testpass123',
  });
  assert.equal(ok.status, 201);
});

test('leaderboard is paginated, carries my row, and uses avatar refs', async () => {
  const page = await owner.get('/api/leaderboard?range=all&limit=2&offset=0');
  assert.equal(page.status, 200);
  assert.equal(page.data.rows.length, 2);
  assert.ok(page.data.total >= 4);
  assert.ok(page.data.me);
  assert.equal(page.data.me.userId, ownerUser.id);
  for (const row of page.data.rows) {
    assert.ok(!String(row.avatar ?? '').startsWith('data:'));
  }

  await outsider.patch('/api/profile', { username: 'b5outsider', displayName: 'Outsider', hideFromCompare: true });
  const board = await owner.get('/api/leaderboard?range=all&limit=50');
  assert.ok(!board.data.rows.some((row) => row.userId === outsiderUser.id));
  const mine = await outsider.get('/api/leaderboard?range=all&limit=50');
  assert.equal(mine.data.me.userId, outsiderUser.id);
  assert.equal(mine.data.me.hidden, true);
  assert.equal(mine.data.me.rank, null);
  await outsider.patch('/api/profile', { username: 'b5outsider', displayName: 'Outsider', hideFromCompare: false });
});

test('chat history paginates with a beforeId cursor', async () => {
  const db = new DatabaseSync(srv.dbPath);
  const insert = db.prepare(
    'INSERT INTO messages (sender_id, recipient_id, body, created_at) VALUES (?, ?, ?, ?)',
  );
  for (let i = 1; i <= 105; i += 1) {
    insert.run(ownerUser.id, modUser.id, `msg ${i}`, new Date().toISOString());
  }
  db.close();

  const latest = await owner.get(`/api/chat/messages?with=${modUser.id}`);
  assert.equal(latest.status, 200);
  assert.equal(latest.data.messages.length, 100);
  assert.equal(latest.data.hasMore, true);
  assert.equal(latest.data.messages[99].body, 'msg 105');

  const older = await owner.get(
    `/api/chat/messages?with=${modUser.id}&beforeId=${latest.data.nextBeforeId}`,
  );
  assert.equal(older.data.messages.length, 5);
  assert.equal(older.data.messages[0].body, 'msg 1');
  assert.equal(older.data.hasMore, false);
});

test('Study Hall shared timer can be started by a member', async () => {
  const rooms = await owner.get('/api/rooms');
  assert.equal(rooms.status, 200);
  const hall = rooms.data.rooms.find((room) => room.name === 'Study Hall');
  assert.ok(hall, 'seeded Study Hall exists');
  assert.equal(hall.ownerId, null);

  await owner.post(`/api/rooms/${hall.id}/join`, {});
  const ws = wsConnect(srv.base, owner.cookie);
  try {
    await ws.opened();
    ws.send({ type: 'room.join', roomId: hall.id });
    await sleep(200);
    ws.clear();
    ws.send({ type: 'room.timer', roomId: hall.id, action: 'start' });
    const state = await ws.waitFor(
      (msg) => msg.type === 'room.state' && msg.room?.timer?.status === 'running',
      4000,
    );
    assert.equal(state.room.timer.status, 'running');
    ws.send({ type: 'room.timer', roomId: hall.id, action: 'reset' });
    await sleep(150);
  } finally {
    ws.close();
  }
});

test('db: unsolicited DM grants no directory visibility; cleanup and busy_timeout work', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wthme-b5db-'));
  process.env.DATA_DIR = dataDir;
  try {
    const store = await import('../server/db.js');
    const victim = await store.createUser({
      username: 'victim',
      displayName: 'Victim',
      passwordHash: 'salt:hash',
    });
    const stranger = await store.createUser({
      username: 'stranger',
      displayName: 'Stranger',
      passwordHash: 'salt:hash',
    });
    await store.createMessage(stranger.id, { recipientId: victim.id, body: 'hi' });
    let visible = (await store.getDirectoryUsersFor(victim.id)).map((user) => user.userId);
    assert.ok(!visible.includes(stranger.id), 'one-way DM stays hidden');

    await store.createMessage(victim.id, { recipientId: stranger.id, body: 'hello' });
    visible = (await store.getDirectoryUsersFor(victim.id)).map((user) => user.userId);
    assert.ok(visible.includes(stranger.id), 'two-way DM is visible');

    await store.blockUser(victim.id, stranger.id);
    visible = (await store.getDirectoryUsersFor(victim.id)).map((user) => user.userId);
    assert.ok(!visible.includes(stranger.id), 'blocked stays hidden');

    const pragma = await store.db.prepare('PRAGMA busy_timeout').get();
    assert.equal(Number(Object.values(pragma)[0]), 5000);

    await store.createSession('expired-hash', victim.id, Date.now() - 1000);
    const token = await store.ensureShareToken(victim.id);
    assert.ok(await store.getPublicShare(token));
    await store.db
      .prepare('UPDATE users SET share_token_expires_at = ? WHERE id = ?')
      .run(Date.now() - 1000, victim.id);
    assert.equal(await store.getPublicShare(token), null, 'expired share link is dead');
    const cleaned = await store.cleanupExpired();
    assert.ok(cleaned.sessions >= 1);
    assert.ok(cleaned.shareTokens >= 1);
    assert.equal((await store.getShareInfo(victim.id)).shareEnabled, false);
  } finally {
    try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
  }
});
