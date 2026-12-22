import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createClient, sleep, startServer, wsConnect } from './helpers.mjs';

// Batch 3: DoS / amplification hardening (QA verify B-H4 + B-H5).
let srv;
let alice;
let bob;
let aliceId;
let roomId;

const SMALL_AVATAR = `data:image/png;base64,${Buffer.alloc(2048, 7).toString('base64')}`;
const HUGE_AVATAR = `data:image/png;base64,${'A'.repeat(200_000)}`;

before(async () => {
  srv = await startServer();
  alice = createClient(srv.base);
  bob = createClient(srv.base);
  aliceId = (await alice.register('alice3', 'Alice')).id;
  await bob.register('bob3', 'Bob');
  await alice.patch('/api/account/privacy', { shareActivity: true });
  await bob.patch('/api/account/privacy', { shareActivity: true });
  roomId = (await alice.post('/api/rooms', { name: 'Batch Three Club' })).data.room.id;
  await bob.post(`/api/rooms/${roomId}/join`, {});
});

after(async () => {
  await srv?.stop();
});

test('garbage reset tokens are cheap and rate-limited (no hashing first)', async () => {
  const anon = createClient(srv.base);
  const started = Date.now();
  const statuses = [];
  for (let i = 0; i < 12; i += 1) {
    const res = await anon.post('/api/auth/reset-password', {
      token: `garbage-token-${i}-xxxxxxxxxxxx`,
      password: 'newpassword123',
    });
    statuses.push(res.status);
  }
  const elapsed = Date.now() - started;
  // First tries are plain invalid-token rejections, then the limiter bites.
  assert.ok(statuses.slice(0, 5).every((status) => status === 400), JSON.stringify(statuses));
  assert.ok(statuses.includes(429), `expected a 429, got ${JSON.stringify(statuses)}`);
  // Twelve scrypt hashes would take well over half a second of CPU; a cheap
  // token lookup answers in a small fraction of that.
  assert.ok(elapsed < 1500, `garbage resets took ${elapsed}ms`);
});

test('password hashing does not block the event loop', async () => {
  // Fire a burst of wrong-password logins (each pays a scrypt verify) and
  // confirm a health request still answers promptly while they run.
  const attempts = Array.from({ length: 8 }, (_, i) =>
    fetch(`${srv.base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice3', password: `wrong-password-${i}` }),
    }),
  );
  await sleep(10);
  const started = Date.now();
  const health = await fetch(`${srv.base}/api/health`);
  const healthMs = Date.now() - started;
  assert.equal(health.status, 200);
  assert.ok(healthMs < 400, `health took ${healthMs}ms during login burst`);
  const results = await Promise.all(attempts);
  assert.ok(results.every((res) => res.status === 401));
});

test('oversized avatars are rejected, normal ones still work', async () => {
  const huge = await alice.patch('/api/profile', { avatar: HUGE_AVATAR });
  assert.equal(huge.status, 400);
  const small = await alice.patch('/api/profile', { avatar: SMALL_AVATAR });
  assert.equal(small.status, 200);
  assert.equal(small.data.user.avatar, SMALL_AVATAR);
});

test('presence payloads reference avatars by URL, never embed data-URLs', async () => {
  const wsA = wsConnect(srv.base, alice.cookie);
  const wsB = wsConnect(srv.base, bob.cookie);
  await Promise.all([wsA.opened(), wsB.opened()]);
  await Promise.all([wsA.waitFor('hello'), wsB.waitFor('hello')]);
  try {
    wsB.clear();
    wsA.send({ type: 'status.update', kind: 'focus', endsAt: Date.now() + 600_000, taskTitle: 'Physics' });
    const presence = await wsB.waitFor(
      (msg) =>
        msg.type === 'presence' &&
        msg.users.some((u) => u.userId === aliceId && u.status?.kind === 'focus'),
    );
    const row = presence.users.find((u) => u.userId === aliceId);
    assert.match(row.avatar, /^\/api\/avatars\/\d+\?v=[0-9a-f]+$/);
    assert.ok(!JSON.stringify(presence).includes('data:image'), 'presence embedded a data-URL');

    // The referenced avatar is served once, cacheable, to signed-in users.
    const served = await bob.get(row.avatar);
    assert.equal(served.status, 200);
    const anon = createClient(srv.base);
    const denied = await anon.get(row.avatar);
    assert.equal(denied.status, 401);
  } finally {
    wsA.close();
    wsB.close();
  }
});

test('status.update flood is coalesced, latest status still arrives', async () => {
  const wsA = wsConnect(srv.base, alice.cookie);
  const wsB = wsConnect(srv.base, bob.cookie);
  await Promise.all([wsA.opened(), wsB.opened()]);
  await Promise.all([wsA.waitFor('hello'), wsB.waitFor('hello')]);
  try {
    await sleep(1100); // let any earlier broadcast window expire
    wsB.clear();
    for (let i = 0; i < 50; i += 1) {
      wsA.send({
        type: 'status.update',
        kind: 'focus',
        endsAt: Date.now() + 600_000 + i * 1000,
        taskTitle: `Flood ${i}`,
      });
    }
    await sleep(1600);
    const presenceMessages = wsB.inbox.filter((msg) => msg.type === 'presence');
    // 50 updates used to mean 50 presence broadcasts to every peer.
    assert.ok(
      presenceMessages.length <= 3,
      `expected coalesced broadcasts, got ${presenceMessages.length}`,
    );
    const totalBytes = presenceMessages.reduce((sum, msg) => sum + JSON.stringify(msg).length, 0);
    assert.ok(totalBytes < 50_000, `presence flood bytes: ${totalBytes}`);
    const latest = presenceMessages[presenceMessages.length - 1];
    const row = latest.users.find((u) => u.userId === aliceId);
    assert.equal(row.status.taskTitle, 'Flood 49');
  } finally {
    wsA.close();
    wsB.close();
  }
});

test('call.decline spam is rate-limited per user', async () => {
  const wsA = wsConnect(srv.base, alice.cookie);
  const wsB = wsConnect(srv.base, bob.cookie);
  await Promise.all([wsA.opened(), wsB.opened()]);
  await Promise.all([wsA.waitFor('hello'), wsB.waitFor('hello')]);
  try {
    const bobId = (await bob.get('/api/auth/me')).data.user.id;
    wsA.clear();
    for (let i = 0; i < 30; i += 1) {
      wsB.send({ type: 'call.decline', fromUserId: aliceId });
    }
    await sleep(600);
    const declines = wsA.inbox.filter((msg) => msg.type === 'call.declined' && msg.byUserId === bobId);
    assert.ok(declines.length <= 10, `expected at most 10 declines, got ${declines.length}`);
    assert.ok(declines.length >= 1, 'first declines should still go through');
  } finally {
    wsA.close();
    wsB.close();
  }
});
