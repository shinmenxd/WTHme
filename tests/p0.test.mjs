import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient, sleep, startServer, wsConnect } from './helpers.mjs';

async function withServer(fn, env = {}) {
  const server = await startServer({ ADMIN_USERNAME: 'admin_p0', ADMIN_PASSWORD: 'adminpass123', DEV_MAIL_OUTBOX: '1', ...env });
  try {
    await fn(server);
  } finally {
    await server.stop();
  }
}

async function registerWithEmail(client, username, email, timezone = 'Asia/Kolkata') {
  const result = await client.post('/api/auth/register', {
    username,
    displayName: username,
    password: 'testpass123',
    email,
    timezone,
  });
  assert.equal(result.status, 201, JSON.stringify(result.data));
  return result.data.user;
}

function tokenFromMail(messages, pattern) {
  const message = [...messages].reverse().find((item) => pattern.test(item.text));
  assert.ok(message, `mail matching ${pattern} was not sent`);
  const match = message.text.match(pattern);
  assert.ok(match?.[1], 'token was not present in the dev mail');
  return decodeURIComponent(match[1]);
}

test('private rooms stay hidden until an invite is accepted', async () => {
  await withServer(async ({ base }) => {
    const alice = createClient(base);
    const bob = createClient(base);
    const carol = createClient(base);
    await alice.register('alice_room', 'Alice');
    const bobUser = await bob.register('bob_room', 'Bob');
    await carol.register('carol_room', 'Carol');

    const created = await alice.post('/api/rooms', { name: 'Private calculus', visibility: 'private' });
    assert.equal(created.status, 201);
    const roomId = created.data.room.id;

    assert.equal((await bob.get(`/api/rooms/${roomId}`)).status, 404);
    assert.equal((await bob.post(`/api/rooms/${roomId}/join`)).status, 403);
    assert.equal((await bob.get(`/api/rooms/${roomId}/messages`)).status, 404);
    const bobLobby = await bob.get('/api/rooms');
    assert.ok(!bobLobby.data.rooms.some((room) => room.id === roomId));

    const invite = await alice.post(`/api/rooms/${roomId}/invites`, { expiresInHours: 24, maxUses: 1 });
    assert.equal(invite.status, 201);
    const accepted = await bob.post(`/api/invites/${invite.data.token}/accept`);
    assert.equal(accepted.status, 200);
    assert.equal(accepted.data.joined, true);
    assert.equal((await bob.get(`/api/rooms/${roomId}`)).status, 200);

    // The one-use invite cannot bring Carol in as well.
    assert.equal((await carol.post(`/api/invites/${invite.data.token}/accept`)).status, 404);

    // Bob is only a member, so he cannot change settings or make invites.
    assert.equal((await bob.patch(`/api/rooms/${roomId}`, { name: 'Taken over' })).status, 403);
    assert.equal((await bob.post(`/api/rooms/${roomId}/invites`, { expiresInHours: 24 })).status, 403);

    const promoted = await alice.patch(`/api/rooms/${roomId}/members/${bobUser.id}`, { role: 'moderator' });
    assert.equal(promoted.status, 200);
    assert.equal((await bob.patch(`/api/rooms/${roomId}`, { name: 'Private calculus club' })).status, 200);

    const banned = await alice.post(`/api/rooms/${roomId}/members/${bobUser.id}/ban`, { banned: true });
    assert.equal(banned.status, 200);
    assert.equal((await bob.get(`/api/rooms/${roomId}`)).status, 404);
    assert.equal((await bob.post(`/api/rooms/${roomId}/join`)).status, 403);
  });
});

test('room chat is member-only and blocked users cannot DM or call through the API', async () => {
  await withServer(async ({ base }) => {
    const alice = createClient(base);
    const bob = createClient(base);
    const carol = createClient(base);
    const aliceUser = await alice.register('alice_chat', 'Alice');
    const bobUser = await bob.register('bob_chat', 'Bob');
    await carol.register('carol_chat', 'Carol');

    const room = await alice.post('/api/rooms', { name: 'Room chat', visibility: 'private' });
    const roomId = room.data.room.id;
    const invite = await alice.post(`/api/rooms/${roomId}/invites`, { expiresInHours: 24 });
    await bob.post(`/api/invites/${invite.data.token}/accept`);

    const aliceWs = wsConnect(base, alice.cookie);
    const bobWs = wsConnect(base, bob.cookie);
    const carolWs = wsConnect(base, carol.cookie);
    await Promise.all([aliceWs.opened(), bobWs.opened(), carolWs.opened()]);
    aliceWs.send({ type: 'room.join', roomId });
    bobWs.send({ type: 'room.join', roomId });
    await aliceWs.waitFor((msg) => msg.type === 'room.state' && msg.room.id === roomId);
    await bobWs.waitFor((msg) => msg.type === 'room.state' && msg.room.id === roomId);

    aliceWs.clear();
    bobWs.clear();
    carolWs.clear();
    aliceWs.send({ type: 'chat.send', roomId, body: 'Room-only hello' });
    const received = await bobWs.waitFor((msg) => msg.type === 'chat.message' && msg.message.body === 'Room-only hello');
    assert.equal(received.message.roomId, roomId);
    await sleep(150);
    assert.ok(!carolWs.inbox.some((msg) => msg.type === 'chat.message'));

    carolWs.send({ type: 'chat.send', roomId, body: 'I should not be here' });
    const denied = await carolWs.waitFor((msg) => msg.type === 'error');
    assert.match(denied.message, /Join this room/);

    assert.equal((await alice.post('/api/blocks', { userId: bobUser.id })).status, 200);
    assert.equal((await bob.get(`/api/chat/messages?with=${aliceUser.id}`)).status, 403);
    bobWs.clear();
    bobWs.send({ type: 'chat.send', toUserId: aliceUser.id, body: 'Blocked DM' });
    const blocked = await bobWs.waitFor((msg) => msg.type === 'error');
    assert.match(blocked.message, /cannot message/);

    aliceWs.close();
    bobWs.close();
    carolWs.close();
  });
});

test('email verification, password reset, sessions, export and deletion work', async () => {
  await withServer(async ({ base }) => {
    const alice = createClient(base);
    await registerWithEmail(alice, 'alice_account', 'alice@example.com');

    let mail = await alice.get('/api/dev/mail');
    const verifyToken = tokenFromMail(mail.data.messages, /verifyEmail=([^\s]+)/);
    assert.equal((await alice.post('/api/auth/verify-email', { token: verifyToken })).status, 200);
    assert.equal((await alice.get('/api/auth/me')).data.user.emailVerified, true);

    const secondSession = createClient(base);
    assert.equal((await secondSession.post('/api/auth/login', { username: 'alice_account', password: 'testpass123' })).status, 200);
    const sessions = await alice.get('/api/account/sessions');
    assert.equal(sessions.status, 200);
    assert.ok(sessions.data.sessions.length >= 2);
    assert.ok(sessions.data.sessions.some((session) => session.current));

    const exported = await alice.post('/api/account/export', { currentPassword: 'testpass123' });
    assert.equal(exported.status, 200);
    const exportText = JSON.stringify(exported.data);
    assert.ok(!exportText.includes('password_hash'));
    assert.ok(!exportText.includes('tracker_token_hash'));
    assert.ok(!exportText.includes('testpass123'));

    const forgot = await alice.post('/api/auth/forgot-password', { email: 'alice@example.com' });
    assert.equal(forgot.status, 200);
    mail = await alice.get('/api/dev/mail');
    const resetToken = tokenFromMail(mail.data.messages, /reset-password\?token=([^\s]+)/);
    assert.equal((await alice.get(`/api/auth/reset-password/${resetToken}`)).status, 200);
    assert.equal((await alice.post('/api/auth/reset-password', { token: resetToken, password: 'newpass123' })).status, 200);
    assert.equal((await alice.post('/api/auth/reset-password', { token: resetToken, password: 'another123' })).status, 400);
    assert.equal((await secondSession.get('/api/auth/me')).status, 401);

    const relogin = createClient(base);
    assert.equal((await relogin.post('/api/auth/login', { username: 'alice_account', password: 'newpass123' })).status, 200);
    assert.equal((await relogin.del('/api/account', { confirmation: 'alice_account', password: 'newpass123' })).status, 200);
    assert.equal((await relogin.get('/api/auth/me')).status, 401);
  });
});

test('timezone is stored per user and used for the study day', async () => {
  await withServer(async ({ base }) => {
    const alice = createClient(base);
    const user = await registerWithEmail(alice, 'alice_tz', 'tz@example.com', 'America/New_York');
    assert.equal(user.timezone, 'America/New_York');

    const changed = await alice.patch('/api/profile', {
      username: 'alice_tz',
      displayName: 'Alice TZ',
      avatar: null,
      timezone: 'Asia/Kolkata',
    });
    assert.equal(changed.status, 200);
    assert.equal(changed.data.user.timezone, 'Asia/Kolkata');
    assert.equal((await alice.patch('/api/profile', {
      username: 'alice_tz',
      displayName: 'Alice TZ',
      avatar: null,
      timezone: 'Not/AZone',
    })).status, 400);
  });
});

test('shared room timer is server controlled and members cannot run it', async () => {
  await withServer(async ({ base }) => {
    const alice = createClient(base);
    const bob = createClient(base);
    await alice.register('alice_timer', 'Alice');
    await bob.register('bob_timer', 'Bob');
    const room = await alice.post('/api/rooms', { name: 'Timer room', visibility: 'public' });
    const roomId = room.data.room.id;
    await bob.post(`/api/rooms/${roomId}/join`);

    const aliceWs = wsConnect(base, alice.cookie);
    const bobWs = wsConnect(base, bob.cookie);
    await Promise.all([aliceWs.opened(), bobWs.opened()]);
    aliceWs.send({ type: 'room.join', roomId });
    bobWs.send({ type: 'room.join', roomId });
    await aliceWs.waitFor((msg) => msg.type === 'room.state' && msg.room.id === roomId);
    await bobWs.waitFor((msg) => msg.type === 'room.state' && msg.room.id === roomId);

    bobWs.clear();
    bobWs.send({ type: 'room.timer', roomId, action: 'start' });
    const denied = await bobWs.waitFor((msg) => msg.type === 'error');
    assert.match(denied.message, /owner or a moderator/);

    aliceWs.clear();
    bobWs.clear();
    aliceWs.send({ type: 'room.timer', roomId, action: 'config', durations: { focusSeconds: 60, shortBreakSeconds: 30, longBreakSeconds: 90 } });
    await bobWs.waitFor((msg) => msg.type === 'room.state' && msg.room.timer.durations.focusSeconds === 60);
    aliceWs.send({ type: 'room.timer', roomId, action: 'start' });
    const running = await bobWs.waitFor((msg) => msg.type === 'room.state' && msg.room.timer.status === 'running');
    assert.equal(running.room.timer.phase, 'focus');
    assert.ok(running.room.timer.remainingSeconds <= 60);

    await sleep(1100);
    aliceWs.send({ type: 'room.timer', roomId, action: 'finish' });
    const finished = await bobWs.waitFor((msg) => msg.type === 'room.state' && msg.room.timer.phase === 'short_break');
    assert.equal(finished.room.timer.status, 'idle');

    const dashboard = await bob.get('/api/dashboard');
    assert.equal(dashboard.status, 200);
    assert.equal(dashboard.data.todayFocusSeconds, 0, 'rounds under one minute are not logged');

    aliceWs.close();
    bobWs.close();
  });
});

test('reports can be reviewed by an admin and readiness does not leak secrets', async () => {
  await withServer(async ({ base }) => {
    const alice = createClient(base);
    const bob = createClient(base);
    const admin = createClient(base);
    await alice.register('alice_report', 'Alice');
    const bobUser = await bob.register('bob_report', 'Bob');
    assert.equal((await admin.post('/api/auth/login', { username: 'admin_p0', password: 'adminpass123' })).status, 200);

    const report = await alice.post('/api/reports', { targetType: 'user', targetId: bobUser.id, reason: 'harassment', details: 'Test report' });
    assert.equal(report.status, 201);
    assert.equal((await alice.get('/api/admin/reports')).status, 403);

    const reports = await admin.get('/api/admin/reports?status=open');
    assert.equal(reports.status, 200);
    assert.ok(reports.data.reports.some((item) => item.id === report.data.reportId));
    const dismissed = await admin.patch(`/api/admin/reports/${report.data.reportId}`, { action: 'dismiss' });
    assert.equal(dismissed.status, 200);
    assert.equal(dismissed.data.report.status, 'dismissed');

    const ready = await alice.get('/api/ready');
    assert.equal(ready.status, 200);
    assert.equal(ready.data.ok, true);
    const readyText = JSON.stringify(ready.data);
    assert.ok(!readyText.includes('adminpass123'));
    assert.ok(!readyText.includes('testpass123'));

    const health = await fetch(`${base}/api/health`);
    assert.match(health.headers.get('content-security-policy') ?? '', /default-src 'self'/);
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  });
});
