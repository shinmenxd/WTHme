import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createClient, sleep, startServer, wsConnect } from './helpers.mjs';

let srv;
let alice;
let bob;
let carol;
let wsA;
let wsB;
let wsC;
let aliceId;
let bobId;
let carolId;
let roomId;

before(async () => {
  srv = await startServer();
  alice = createClient(srv.base);
  bob = createClient(srv.base);
  carol = createClient(srv.base);
  aliceId = (await alice.register('alice', 'Alice')).id;
  bobId = (await bob.register('bob', 'Bob')).id;
  carolId = (await carol.register('carol', 'Carol')).id;
  // Activity sharing is off until allowed; everyone allows it for these tests.
  await alice.patch('/api/account/privacy', { shareActivity: true });
  await bob.patch('/api/account/privacy', { shareActivity: true });
  await carol.patch('/api/account/privacy', { shareActivity: true });
  roomId = (await alice.post('/api/rooms', { name: 'Calculus Club' })).data.room.id;
  // Make Bob and Carol members so they share the room for presence/chat tests.
  await bob.post(`/api/rooms/${roomId}/join`, {});
  await carol.post(`/api/rooms/${roomId}/join`, {});

  wsA = wsConnect(srv.base, alice.cookie);
  wsB = wsConnect(srv.base, bob.cookie);
  wsC = wsConnect(srv.base, carol.cookie);
  await Promise.all([wsA.opened(), wsB.opened(), wsC.opened()]);
  await Promise.all([wsA.waitFor('hello'), wsB.waitFor('hello'), wsC.waitFor('hello')]);
});

after(async () => {
  for (const ws of [wsA, wsB, wsC]) {
    try {
      ws?.close();
    } catch {
      // Already closed.
    }
  }
  await srv?.stop();
});

test('unauthenticated realtime connections are rejected', async () => {
  const anon = wsConnect(srv.base, '');
  await assert.rejects(() => anon.opened(), /401|403|rejected/i);
});

test('presence shows who is online and what they are focusing on', async () => {
  wsA.send({
    type: 'status.update',
    kind: 'focus',
    endsAt: Date.now() + 10 * 60 * 1000,
    taskTitle: 'Linear algebra',
  });
  const presence = await wsB.waitFor(
    (msg) =>
      msg.type === 'presence' &&
      msg.users.some((u) => u.userId === aliceId && u.status?.kind === 'focus' && u.status?.taskTitle === 'Linear algebra'),
  );
  const aliceRow = presence.users.find((u) => u.userId === aliceId);
  assert.equal(aliceRow.online, true);
  assert.equal(aliceRow.status.kind, 'focus');

  wsA.send({ type: 'status.update', kind: 'break', endsAt: Date.now() + 5 * 60 * 1000, taskTitle: null });
  await wsB.waitFor(
    (msg) =>
      msg.type === 'presence' &&
      msg.users.some((u) => u.userId === aliceId && u.status?.kind === 'break'),
  );
  // Back to focus for the room tests.
  wsA.send({
    type: 'status.update',
    kind: 'focus',
    endsAt: Date.now() + 10 * 60 * 1000,
    taskTitle: 'Linear algebra',
  });
});

test('consent: activity is hidden from others until sharing is allowed', async () => {
  await bob.patch('/api/account/privacy', { shareActivity: false });
  wsA.clear();
  wsB.clear();
  wsB.send({
    type: 'status.update',
    kind: 'tracking',
    startedAt: Date.now() - 60_000,
    taskTitle: 'GTA 5',
  });

  // Alice only sees Bob online and idle — no activity name, no timer.
  const hidden = await wsA.waitFor(
    (msg) =>
      msg.type === 'presence' &&
      msg.users.some((u) => u.userId === bobId && u.online === true && u.status?.kind === 'idle'),
  );
  const bobRow = hidden.users.find((u) => u.userId === bobId);
  assert.equal(bobRow.status.taskTitle, null);
  assert.equal(bobRow.away, false);

  // Bob still sees his own running watch.
  const own = await wsB.waitFor(
    (msg) =>
      msg.type === 'presence' &&
      msg.users.some(
        (u) => u.userId === bobId && u.status?.kind === 'tracking' && u.status?.taskTitle === 'GTA 5',
      ),
  );
  assert.ok(own);

  // Allowing sharing reveals it again, without Bob restarting anything.
  wsA.clear();
  await bob.patch('/api/account/privacy', { shareActivity: true });
  await wsA.waitFor(
    (msg) =>
      msg.type === 'presence' &&
      msg.users.some(
        (u) => u.userId === bobId && u.status?.kind === 'tracking' && u.status?.taskTitle === 'GTA 5',
      ),
  );
  wsB.send({ type: 'status.update', kind: 'idle', endsAt: null, taskTitle: null });
});

test('rooms: join, late joining member, status changes and leave', async () => {
  wsA.send({ type: 'room.join', roomId });
  const stateA = await wsA.waitFor((msg) => msg.type === 'room.state' && msg.room.id === roomId);
  assert.equal(stateA.room.members.length, 1);
  assert.equal(stateA.room.members[0].userId, aliceId);
  assert.equal(stateA.room.members[0].status.kind, 'focus');
  assert.equal(stateA.room.members[0].status.taskTitle, 'Linear algebra');

  // Bob joins late and sees Alice already there.
  wsA.clear();
  wsB.send({ type: 'room.join', roomId });
  const stateB = await wsB.waitFor(
    (msg) => msg.type === 'room.state' && msg.room.id === roomId && msg.room.members.length === 2,
  );
  assert.ok(stateB.room.members.some((m) => m.userId === aliceId && m.status.kind === 'focus'));
  const stateA2 = await wsA.waitFor(
    (msg) => msg.type === 'room.state' && msg.room.id === roomId && msg.room.members.length === 2,
  );
  assert.ok(stateA2.room.members.some((m) => m.userId === bobId));

  // Bob starts a break; Alice sees it right away.
  wsB.send({ type: 'status.update', kind: 'break', endsAt: Date.now() + 300_000, taskTitle: null });
  const afterBreak = await wsA.waitFor(
    (msg) =>
      msg.type === 'room.state' &&
      msg.room.id === roomId &&
      msg.room.members.some((m) => m.userId === bobId && m.status.kind === 'break'),
  );
  assert.ok(afterBreak.room.members.find((m) => m.userId === bobId).status.kind === 'break');

  wsB.send({ type: 'room.leave' });
  await wsA.waitFor(
    (msg) => msg.type === 'room.state' && msg.room.id === roomId && msg.room.members.length === 1,
  );
  // Joining a room that does not exist returns an error.
  wsB.send({ type: 'room.join', roomId: 99999 });
  const err = await wsB.waitFor((msg) => msg.type === 'error' && /room/i.test(msg.message));
  assert.ok(err);
});

test('room chat and private chat are delivered to the right people only', async () => {
  // Re-join Bob to the room for chat delivery.
  wsB.send({ type: 'room.join', roomId });
  await wsB.waitFor((msg) => msg.type === 'room.state' && msg.room.id === roomId);

  wsA.send({ type: 'chat.send', roomId, body: 'Hello everyone in the room' });
  const roomB = await wsB.waitFor((msg) => msg.type === 'chat.message' && msg.message.body === 'Hello everyone in the room');
  assert.equal(roomB.message.senderId, aliceId);
  assert.equal(roomB.message.roomId, roomId);
  await wsA.waitFor((msg) => msg.type === 'chat.message' && msg.message.body === 'Hello everyone in the room');
  await wsC.waitFor((msg) => msg.type === 'chat.message' && msg.message.body === 'Hello everyone in the room');

  wsC.clear();
  wsB.clear();
  wsA.send({ type: 'chat.send', toUserId: bobId, body: 'Private note for Bob only' });
  const dmB = await wsB.waitFor((msg) => msg.type === 'chat.message' && msg.message.body === 'Private note for Bob only');
  assert.equal(dmB.message.recipientId, bobId);
  await wsA.waitFor((msg) => msg.type === 'chat.message' && msg.message.body === 'Private note for Bob only');
  await sleep(250);
  assert.ok(
    !wsC.inbox.some((msg) => msg.type === 'chat.message' && msg.message.body === 'Private note for Bob only'),
    'Carol must not get Alice and Bob private chat',
  );

  // History: Alice and Bob see their private thread; Carol cannot fetch it.
  const aliceHistory = await alice.get(`/api/chat/messages?with=${bobId}`);
  assert.ok(aliceHistory.data.messages.some((m) => m.body === 'Private note for Bob only'));
  const bobHistory = await bob.get(`/api/chat/messages?with=${aliceId}`);
  assert.ok(bobHistory.data.messages.some((m) => m.body === 'Private note for Bob only'));
  const carolHistory = await carol.get(`/api/chat/messages?with=${bobId}`);
  assert.ok(!carolHistory.data.messages.some((m) => m.body === 'Private note for Bob only'));
  const roomHistory = await carol.get(`/api/rooms/${roomId}/messages`);
  assert.ok(roomHistory.data.messages.some((m) => m.body === 'Hello everyone in the room'));

  // An empty message is rejected and not broadcast.
  wsA.clear();
  wsA.send({ type: 'chat.send', roomId, body: '   ' });
  await wsA.waitFor((msg) => msg.type === 'error' && /message/i.test(msg.message));
});

test('voice: server checks membership, rings the right person and relays speaking', async () => {
  // Room call requires actually being in the room (WS-joined).
  wsC.clear();
  wsC.send({ type: 'voice.join', scope: 'room', roomId });
  await wsC.waitFor((msg) => msg.type === 'error' && /join the room/i.test(msg.message));

  // A DM call to someone offline is refused.
  wsA.clear();
  wsA.send({ type: 'voice.join', scope: 'dm', toUserId: 999999 });
  await wsA.waitFor((msg) => msg.type === 'error' && /offline|account/i.test(msg.message));

  // Room call: Alice and Bob join, speaking and signalling relay between them.
  wsA.clear();
  wsB.clear();
  wsA.send({ type: 'room.join', roomId });
  wsB.send({ type: 'room.join', roomId });
  await wsA.waitFor((msg) => msg.type === 'room.state' && msg.room.id === roomId);
  await wsB.waitFor((msg) => msg.type === 'room.state' && msg.room.id === roomId);

  wsA.send({ type: 'voice.join', scope: 'room', roomId });
  await wsA.waitFor((msg) => msg.type === 'voice.joined');
  wsB.send({ type: 'voice.join', scope: 'room', roomId });
  const joinedB = await wsB.waitFor((msg) => msg.type === 'voice.joined');
  assert.ok(joinedB.peers.some((peer) => peer.userId === aliceId));
  await wsA.waitFor((msg) => msg.type === 'voice.peer-joined' && msg.peer.userId === bobId);

  wsA.send({ type: 'voice.speaking', speaking: true });
  const speaking = await wsB.waitFor((msg) => msg.type === 'voice.speaking' && msg.userId === aliceId);
  assert.equal(speaking.speaking, true);
  wsA.send({ type: 'voice.speaking', speaking: false });
  const stopped = await wsB.waitFor(
    (msg) => msg.type === 'voice.speaking' && msg.userId === aliceId && msg.speaking === false,
  );
  assert.equal(stopped.speaking, false);

  // Signalling only works inside the same call.
  wsA.send({ type: 'rtc.offer', to: carolId, sdp: { type: 'offer', sdp: 'x' } });
  wsC.clear();
  wsB.send({ type: 'rtc.offer', to: aliceId, sdp: { type: 'offer', sdp: 'v=0' } });
  const offer = await wsA.waitFor((msg) => msg.type === 'rtc.offer' && msg.from.userId === bobId);
  assert.equal(offer.sdp.sdp, 'v=0');
  await sleep(150);
  assert.ok(!wsC.inbox.some((msg) => msg.type === 'rtc.offer'), 'signals must not leak outside the call');

  // Private call: Carol is online and gets the ring; she declines.
  wsA.send({ type: 'voice.leave' });
  wsB.send({ type: 'voice.leave' });
  wsA.clear();
  wsC.clear();
  wsA.send({ type: 'voice.join', scope: 'dm', toUserId: carolId });
  await wsA.waitFor((msg) => msg.type === 'voice.joined');
  const incoming = await wsC.waitFor((msg) => msg.type === 'call.incoming' && msg.from.userId === aliceId);
  assert.match(incoming.callKey, /^dm:/);
  wsC.send({ type: 'call.decline', fromUserId: aliceId });
  const declined = await wsA.waitFor((msg) => msg.type === 'call.declined' && msg.byUserId === carolId);
  assert.ok(declined);
  wsA.send({ type: 'voice.leave' });
});

test('disconnect and reconnect update presence; a second tab replaces the first', async () => {
  wsB.close();
  await wsA.waitFor(
    (msg) => msg.type === 'presence' && msg.users.some((u) => u.userId === bobId && u.online === false),
  );

  const wsB2 = wsConnect(srv.base, bob.cookie);
  await wsB2.opened();
  await wsB2.waitFor('hello');
  await wsA.waitFor(
    (msg) => msg.type === 'presence' && msg.users.some((u) => u.userId === bobId && u.online === true),
  );
  wsB2.close();

  // Duplicate tab: opening a new socket for Alice closes the old one with code 4000.
  const closed = new Promise((resolve) => wsA.socket.once('close', (code) => resolve(code)));
  const wsA2 = wsConnect(srv.base, alice.cookie);
  await wsA2.opened();
  assert.equal(await closed, 4000);
  await wsA2.waitFor('hello');
  wsA2.send({ type: 'status.update', kind: 'idle', endsAt: null, taskTitle: null });
  wsA2.close();
});

test('a running watch stays visible as away after the tab closes', async () => {
  const dave = createClient(srv.base);
  const daveId = (await dave.register('dave', 'Dave')).id;
  await dave.patch('/api/account/privacy', { shareActivity: true });
  await dave.post(`/api/rooms/${roomId}/join`, {});

  const wsA2 = wsConnect(srv.base, alice.cookie);
  const wsD = wsConnect(srv.base, dave.cookie);
  await Promise.all([wsA2.opened(), wsD.opened()]);
  await Promise.all([wsA2.waitFor('hello'), wsD.waitFor('hello')]);
  wsA2.send({ type: 'room.join', roomId });
  wsD.send({ type: 'room.join', roomId });
  wsD.send({ type: 'status.update', kind: 'tracking', startedAt: Date.now() - 60_000, taskTitle: 'GTA 5' });
  await wsA2.waitFor(
    (msg) =>
      msg.type === 'room.state' &&
      msg.room.members.some((m) => m.userId === daveId && m.status?.kind === 'tracking'),
  );

  wsA2.clear();
  wsD.close();
  const away = await wsA2.waitFor(
    (msg) =>
      msg.type === 'room.state' &&
      msg.room.members.some((m) => m.userId === daveId && m.away === true && m.status?.taskTitle === 'GTA 5'),
  );
  assert.ok(away);
  wsA2.close();
});

test('blocking ends a DM call and a DM ring on both sides', async () => {
  const eve = createClient(srv.base);
  const frank = createClient(srv.base);
  const grace = createClient(srv.base);
  const eveId = (await eve.register('eve', 'Eve')).id;
  const frankId = (await frank.register('frank', 'Frank')).id;
  const graceId = (await grace.register('grace', 'Grace')).id;
  const wsE = wsConnect(srv.base, eve.cookie);
  const wsF = wsConnect(srv.base, frank.cookie);
  const wsG = wsConnect(srv.base, grace.cookie);
  await Promise.all([wsE.opened(), wsF.opened(), wsG.opened()]);
  await Promise.all([wsE.waitFor('hello'), wsF.waitFor('hello'), wsG.waitFor('hello')]);

  // Both in a DM call; Eve blocks Frank mid-call.
  wsE.send({ type: 'voice.join', scope: 'dm', toUserId: frankId });
  await wsE.waitFor('voice.joined');
  await wsF.waitFor((msg) => msg.type === 'call.incoming' && msg.from.userId === eveId);
  wsF.send({ type: 'voice.join', scope: 'dm', toUserId: eveId });
  await wsF.waitFor('voice.joined');
  await wsE.waitFor((msg) => msg.type === 'voice.peer-joined' && msg.peer.userId === frankId);

  wsE.clear();
  wsF.clear();
  const blocked = await eve.post('/api/blocks', { userId: frankId });
  assert.equal(blocked.status, 200);
  // Frank is told Eve left / the call is cancelled; Eve is told too, so
  // neither client keeps a live call with the other.
  await wsF.waitFor(
    (msg) =>
      (msg.type === 'voice.peer-left' && msg.userId === eveId) ||
      (msg.type === 'call.cancelled' && msg.fromUserId === eveId),
  );
  await wsE.waitFor((msg) => msg.type === 'call.cancelled' && msg.fromUserId === frankId);
  // The call is really over server-side: signalling no longer relays, and
  // neither side can rejoin a DM call with the other while blocked.
  wsF.clear();
  wsE.send({ type: 'rtc.offer', to: frankId, sdp: { type: 'offer', sdp: 'v=0' } });
  await sleep(150);
  assert.ok(!wsF.inbox.some((msg) => msg.type === 'rtc.offer'));
  wsF.send({ type: 'voice.join', scope: 'dm', toUserId: eveId });
  await wsF.waitFor((msg) => msg.type === 'error' && /cannot call/i.test(msg.message));

  // Ringing case: Grace calls Eve, Eve blocks Grace before answering.
  wsE.clear();
  wsG.clear();
  wsG.send({ type: 'voice.join', scope: 'dm', toUserId: eveId });
  await wsG.waitFor('voice.joined');
  await wsE.waitFor((msg) => msg.type === 'call.incoming' && msg.from.userId === graceId);
  const blockedRing = await eve.post('/api/blocks', { userId: graceId });
  assert.equal(blockedRing.status, 200);
  // Grace's outgoing ring ends and Eve's incoming prompt is cancelled.
  await wsG.waitFor((msg) => msg.type === 'call.cancelled' && msg.fromUserId === eveId);
  await wsE.waitFor((msg) => msg.type === 'call.cancelled' && msg.fromUserId === graceId);

  wsE.close();
  wsF.close();
  wsG.close();
});
