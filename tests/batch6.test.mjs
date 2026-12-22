// Batch 6: remaining re-audit items — leaderboard farming / triple-count,
// REST avatar embedding, profile + login throttling and timing, restore
// guard beyond the pid file, and block enforcement in room voice.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { ROOT, createClient, sleep, startServer, wsConnect } from './helpers.mjs';

let srv;
let alice;
let bob;
let carol;
let aliceId;
let bobId;
let carolId;

// ~120 KB data-URL, under the 150 KB avatar cap.
const BIG_AVATAR = `data:image/png;base64,${'A'.repeat(120_000)}`;

before(async () => {
  srv = await startServer();
  alice = createClient(srv.base);
  bob = createClient(srv.base);
  carol = createClient(srv.base);
  aliceId = (await alice.register('b6alice', 'Alice')).id;
  bobId = (await bob.register('b6bob', 'Bob')).id;
  carolId = (await carol.register('b6carol', 'Carol')).id;
});

after(async () => {
  await srv.stop();
});

test('leaderboard farming: ten instant 4-hour claims credit only 4 hours', async () => {
  let credited = 0;
  for (let i = 0; i < 10; i += 1) {
    const res = await alice.post('/api/sessions', { durationSeconds: 4 * 3600 });
    assert.ok([200, 201].includes(res.status), `status ${res.status}`);
    credited += res.data.session.durationSeconds;
  }
  assert.equal(credited, 4 * 3600);
  const board = await alice.get('/api/leaderboard?range=today');
  const mine = board.data.rows.find((row) => row.isMe);
  assert.equal(mine.focusSeconds, 4 * 3600);
});

test('overlapping personal and room-style claims do not triple-count', async () => {
  // Bob logs a 1-hour personal session, then instant claims over the same
  // minutes (stopwatch / room round ending now) add nothing.
  const first = await bob.post('/api/sessions', { durationSeconds: 3600 });
  assert.equal(first.data.session.durationSeconds, 3600);
  const second = await bob.post('/api/sessions', { durationSeconds: 3600 });
  assert.equal(second.data.session.durationSeconds, 0);
  const third = await bob.post('/api/sessions', { durationSeconds: 1800 });
  assert.equal(third.data.session.durationSeconds, 0);
  const dash = await bob.get('/api/dashboard');
  assert.equal(dash.data.todayFocusSeconds, 3600);
});

test('manual learning entries respect the 24h cap including focus time', async () => {
  // Alice already has 4h focus today; 21h of manual time must not fit.
  const tooMuch = await alice.post('/api/activity', {
    kind: 'book',
    name: 'Book',
    topic: 'Reading',
    minutes: 12 * 60,
  });
  assert.equal(tooMuch.status, 201); // 12h fits (4 + 12 = 16h)
  const overflow = await alice.post('/api/activity', {
    kind: 'book',
    name: 'Book',
    topic: 'More reading',
    minutes: 9 * 60,
  });
  assert.equal(overflow.status, 400);
  assert.match(overflow.data.error, /24 hours/);
});

test('chat history, friends, members, share and export use avatar refs', async () => {
  const set = await alice.patch('/api/profile', { avatar: BIG_AVATAR });
  assert.equal(set.status, 200);

  // Room + 30 messages from Alice.
  const room = (await alice.post('/api/rooms', { name: 'Avatar Room', visibility: 'public' })).data.room;
  await bob.post(`/api/rooms/${room.id}/join`, {});
  const wsA = wsConnect(srv.base, alice.cookie);
  await wsA.opened();
  await wsA.waitFor('hello');
  wsA.send({ type: 'room.join', roomId: room.id });
  await wsA.waitFor((msg) => msg.type === 'room.state');
  for (let i = 0; i < 15; i += 1) {
    wsA.send({ type: 'chat.send', roomId: room.id, body: `message ${i}` });
  }
  await sleep(400);
  wsA.close();

  const history = await bob.get(`/api/rooms/${room.id}/messages?limit=100`);
  assert.equal(history.data.messages.length, 15);
  for (const message of history.data.messages) {
    assert.match(message.senderAvatar, /^\/api\/avatars\/\d+\?v=[0-9a-f]+$/);
  }
  const historyBytes = JSON.stringify(history.data).length;
  assert.ok(historyBytes < 50_000, `history payload ${historyBytes} bytes, was ~1.8 MB embedded`);

  const members = await bob.get(`/api/rooms/${room.id}/members`);
  const aliceMember = members.data.members.find((member) => member.userId === aliceId);
  assert.match(aliceMember.avatar, /^\/api\/avatars\//);

  // Friends list.
  await alice.post('/api/friends/request', { username: 'b6bob' });
  await bob.post('/api/friends/respond', { userId: aliceId, accept: true });
  const friends = await bob.get('/api/friends');
  assert.match(friends.data.friends[0].avatar, /^\/api\/avatars\//);

  // Public share: ref in JSON, image served by the token-scoped route.
  const share = await alice.post('/api/share', { currentPassword: 'testpass123' });
  assert.equal(share.status, 200);
  const token = share.data.shareToken;
  const anon = createClient(srv.base);
  const pub = await anon.get(`/api/public/share/${token}`);
  assert.equal(pub.status, 200);
  assert.match(pub.data.profile.avatar, /^\/api\/public\/share\/.+\/avatar\?v=[0-9a-f]+$/);
  const img = await fetch(`${srv.base}${pub.data.profile.avatar}`);
  assert.equal(img.status, 200);
  assert.match(img.headers.get('content-type'), /image\/png/);
  assert.ok((await img.arrayBuffer()).byteLength > 50_000);

  // Export: photo once in profile, refs in messages.
  const exported = await alice.post('/api/account/export', { currentPassword: 'testpass123' });
  assert.equal(exported.status, 200);
  assert.equal(exported.data.profile.avatar, BIG_AVATAR);
  for (const message of exported.data.messages.authored) {
    assert.ok(!String(message.senderAvatar ?? '').startsWith('data:'));
  }
  const occurrences = JSON.stringify(exported.data).split(BIG_AVATAR).length - 1;
  assert.equal(occurrences, 1);
});

test('profile PATCH flood is rate-limited', async () => {
  let limited = 0;
  const statuses = [];
  for (let i = 0; i < 30; i += 1) {
    const res = await carol.patch('/api/profile', { displayName: `Carol ${i}` });
    statuses.push(res.status);
    if (res.status === 429) limited += 1;
  }
  assert.ok(limited >= 5, `expected 429s in flood, got ${limited}, statuses ${statuses.join(',')}`);
});

test('login timing does not reveal whether the account exists', async () => {
  const anon = createClient(srv.base);
  async function timed(username) {
    const started = Date.now();
    const res = await anon.post('/api/auth/login', { username, password: 'wrongpass123' });
    return { ms: Date.now() - started, status: res.status };
  }
  // Warm up, then compare medians of a few tries.
  await timed('b6alice');
  const wrongPassword = [];
  const unknownUser = [];
  for (let i = 0; i < 3; i += 1) {
    wrongPassword.push((await timed('b6alice')).ms);
    unknownUser.push((await timed(`nosuchuser${i}`)).ms);
  }
  const median = (values) => values.sort((a, b) => a - b)[1];
  const wrong = median(wrongPassword);
  const unknown = median(unknownUser);
  assert.ok(unknown > 15, `unknown-user login too fast (${unknown} ms) — dummy verify missing`);
  assert.ok(
    unknown / wrong > 0.4 && unknown / wrong < 2.5,
    `timing oracle: wrong=${wrong} ms unknown=${unknown} ms`,
  );
});

test('rotating-username login flood hits the per-IP ceiling', async () => {
  // Separate server so the shared one is not polluted for other tests.
  const isolated = await startServer();
  try {
    const anon = createClient(isolated.base);
    let limitedAt = -1;
    for (let i = 0; i < 220; i += 1) {
      const res = await anon.post('/api/auth/login', {
        username: `rotate${i}`,
        password: 'wrongpass123',
      });
      if (res.status === 429) {
        limitedAt = i;
        break;
      }
    }
    assert.ok(limitedAt > 0 && limitedAt <= 205, `per-IP login ceiling at ${limitedAt}`);
  } finally {
    await isolated.stop();
  }
});

test('restore refuses with pid file deleted while the server runs', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wthme-restore6-'));
  const backupPath = path.join(dir, 'backup.db');
  const backup = new DatabaseSync(backupPath);
  backup.exec(
    'CREATE TABLE users (id INTEGER); CREATE TABLE rooms (id INTEGER); CREATE TABLE activities (id INTEGER);',
  );
  backup.close();

  // srv is running against srv.dataDir; delete its pid file and try.
  fs.rmSync(path.join(srv.dataDir, 'server.pid'), { force: true });
  const refused = spawnSync(process.execPath, [path.join(ROOT, 'scripts/restore-db.mjs'), backupPath], {
    env: { ...process.env, DATA_DIR: srv.dataDir },
    encoding: 'utf8',
  });
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /running|open|locked/i);

  // Server still healthy afterwards.
  const health = await fetch(`${srv.base}/api/health`);
  assert.ok(health.ok);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('blocked pair cannot see, hear, or signal each other in room voice', async () => {
  const room = (await alice.post('/api/rooms', { name: 'Voice Room', visibility: 'public' })).data.room;
  await bob.post(`/api/rooms/${room.id}/join`, {});
  await carol.post(`/api/rooms/${room.id}/join`, {});

  const wsA = wsConnect(srv.base, alice.cookie);
  const wsB = wsConnect(srv.base, bob.cookie);
  const wsC = wsConnect(srv.base, carol.cookie);
  await Promise.all([wsA.opened(), wsB.opened(), wsC.opened()]);
  await Promise.all([wsA.waitFor('hello'), wsB.waitFor('hello'), wsC.waitFor('hello')]);
  for (const ws of [wsA, wsB, wsC]) ws.send({ type: 'room.join', roomId: room.id });
  await sleep(200);

  // Alice blocks Bob before the call starts.
  await alice.post('/api/blocks', { userId: bobId });

  wsA.send({ type: 'voice.join', scope: 'room', roomId: room.id });
  await wsA.waitFor('voice.joined');
  wsB.send({ type: 'voice.join', scope: 'room', roomId: room.id });
  const joinedB = await wsB.waitFor('voice.joined');
  assert.ok(!joinedB.peers.some((peer) => peer.userId === aliceId), 'Bob must not see Alice as a peer');
  wsC.send({ type: 'voice.join', scope: 'room', roomId: room.id });
  const joinedC = await wsC.waitFor('voice.joined');
  assert.ok(joinedC.peers.some((peer) => peer.userId === aliceId), 'Carol still sees Alice');
  assert.ok(joinedC.peers.some((peer) => peer.userId === bobId), 'Carol still sees Bob');

  await sleep(200);
  assert.ok(
    !wsA.inbox.some((msg) => msg.type === 'voice.peer-joined' && msg.peer.userId === bobId),
    'Alice must not be told Bob joined the call',
  );

  // Speaking and RTC signalling do not cross the block.
  wsB.clear();
  wsC.clear();
  wsA.send({ type: 'voice.speaking', speaking: true });
  await wsC.waitFor((msg) => msg.type === 'voice.speaking' && msg.userId === aliceId);
  wsA.send({ type: 'rtc.offer', to: bobId, sdp: { type: 'offer', sdp: 'v=0' } });
  wsA.send({ type: 'rtc.offer', to: carolId, sdp: { type: 'offer', sdp: 'v=0' } });
  await wsC.waitFor((msg) => msg.type === 'rtc.offer' && msg.from.userId === aliceId);
  await sleep(200);
  assert.ok(!wsB.inbox.some((msg) => msg.type === 'voice.speaking' && msg.userId === aliceId));
  assert.ok(!wsB.inbox.some((msg) => msg.type === 'rtc.offer'));

  // Unblock, then block again mid-call: the pair is severed at once.
  await alice.del(`/api/blocks/${bobId}`);
  await alice.post('/api/blocks', { userId: bobId });
  await wsB.waitFor((msg) => msg.type === 'voice.peer-left' && msg.userId === aliceId);
  await wsA.waitFor((msg) => msg.type === 'voice.peer-left' && msg.userId === bobId);

  wsA.close();
  wsB.close();
  wsC.close();
});
