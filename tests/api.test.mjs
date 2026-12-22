import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createClient, startServer } from './helpers.mjs';

let srv;
let alice;
let bob;
let carol;
let anon;

before(async () => {
  srv = await startServer();
  alice = createClient(srv.base);
  bob = createClient(srv.base);
  carol = createClient(srv.base);
  anon = createClient(srv.base);
  await alice.register('alice', 'Alice');
  await bob.register('bob', 'Bob');
  await carol.register('carol', 'Carol');
  // Auto-tracking is off until allowed; Alice allows it for the tracker tests.
  await alice.patch('/api/account/privacy', { autoTracking: true });
});

after(async () => {
  await srv?.stop();
});

const isoSecondsAgo = (seconds) => new Date(Date.now() - seconds * 1000).toISOString();

test('health check and security headers', async () => {
  const res = await anon.get('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.data.ok, true);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('x-powered-by'), null);
});

test('auth: register, login, logout and session checks', async () => {
  assert.equal((await anon.get('/api/auth/me')).status, 401);
  const bad = await anon.post('/api/auth/login', { username: 'alice', password: 'wrong-password' });
  assert.equal(bad.status, 401);

  const login = createClient(srv.base);
  const ok = await login.post('/api/auth/login', { username: 'alice', password: 'testpass123' });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.user.username, 'alice');
  const me = await login.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.data.user.displayName, 'Alice');
  await login.post('/api/auth/logout');
  assert.equal((await login.get('/api/auth/me')).status, 401);

  const dup = await anon.post('/api/auth/register', {
    username: 'alice',
    displayName: 'Alice 2',
    password: 'testpass123',
  });
  assert.equal(dup.status, 409);
});

test('tracker token is shown once and stored only as a hash', async () => {
  const share = await alice.post('/api/share', { currentPassword: 'testpass123' });
  assert.equal(share.status, 200);
  assert.equal(share.data.trackerTokenSet, true);
  const token = share.data.trackerToken;
  assert.equal(typeof token, 'string');
  assert.ok(token.length >= 16);

  const again = await alice.get('/api/share');
  assert.equal(again.status, 200);
  assert.equal(again.data.trackerToken, undefined);
  assert.equal(again.data.trackerTokenSet, true);
  assert.ok(!JSON.stringify(again.data).includes(token));

  const me = await alice.get('/api/auth/me');
  assert.ok(!JSON.stringify(me.data).includes(token));
  assert.ok(!JSON.stringify(share.data).includes('tracker_token_hash'));

  const db = new DatabaseSync(srv.dbPath, { readOnly: true });
  const row = db.prepare("SELECT tracker_token, tracker_token_hash FROM users WHERE username = 'alice'").get();
  db.close();
  assert.equal(row.tracker_token, null);
  assert.equal(row.tracker_token_hash, crypto.createHash('sha256').update(token).digest('hex'));
  assert.notEqual(row.tracker_token_hash, token);
  assert.ok(!srv.logs().includes(token));

  // The tracker token is not an account session.
  assert.equal((await anon.get('/api/auth/me', { Authorization: `Bearer ${token}` })).status, 401);
  assert.equal(
    (await anon.post('/api/tasks', { title: 'Hacked' }, { Authorization: `Bearer ${token}` })).status,
    401,
  );
  assert.equal(
    (await anon.get('/api/activity', undefined, { Authorization: `Bearer ${token}` })).status,
    401,
  );
});

test('tracker ingest: validation, classification and idempotency', async () => {
  const share = await alice.post('/api/tracker/token', { currentPassword: 'testpass123' });
  const token = share.data.trackerToken;
  assert.ok(token);

  assert.equal((await anon.post('/api/tracker/activity', { entries: [] })).status, 401);
  assert.equal(
    (await anon.post('/api/tracker/activity', { entries: [] }, { Authorization: 'Bearer wrong-token-123456' }))
      .status,
    401,
  );

  const headers = { Authorization: `Bearer ${token}` };
  const empty = await anon.post('/api/tracker/activity', { entries: [] }, headers);
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.data, { saved: 0, skipped: 0 });

  const mixed = await anon.post(
    '/api/tracker/activity',
    {
      entries: [
        { kind: 'game', name: 'GTA 5', topic: 'Gaming', seconds: 2, id: 'too-short-0001' },
        { kind: 'game', name: 'GTA 5', topic: 'Gaming', seconds: 999999, id: 'too-long-0001' },
        { site: '<script>alert(1)</script>', seconds: 60, id: 'bad-site-0001' },
        { name: '', seconds: 60, id: 'no-name-00001' },
        {
          kind: 'game',
          name: 'GTA 5',
          topic: 'Gaming',
          seconds: 3600,
          startedAt: isoSecondsAgo(3600),
          id: 'gta-session-0001',
        },
      ],
    },
    headers,
  );
  assert.equal(mixed.status, 200);
  assert.equal(mixed.data.saved, 1);
  assert.equal(mixed.data.skipped, 4);

  // Same id again is skipped (no duplicate).
  const retry = await anon.post(
    '/api/tracker/activity',
    {
      entries: [
        {
          kind: 'game',
          name: 'GTA 5',
          topic: 'Gaming',
          seconds: 3600,
          startedAt: isoSecondsAgo(3600),
          id: 'gta-session-0001',
        },
      ],
    },
    headers,
  );
  assert.equal(retry.data.saved, 0);
  assert.equal(retry.data.skipped, 1);

  const entries = (await alice.get('/api/activity')).data.entries;
  const gta = entries.filter((entry) => entry.name === 'GTA 5');
  assert.equal(gta.length, 1);
  assert.equal(gta[0].kind, 'game');
  assert.equal(gta[0].source, 'tracker');
  assert.equal(gta[0].seconds, 3600);
});

test('consent: auto-tracking stays off until the user allows it', async () => {
  const dave = createClient(srv.base);
  const registered = await dave.register('dave', 'Dave');
  assert.equal(registered.autoTracking, null);
  assert.equal(registered.shareActivity, null);
  assert.equal(registered.soundsEnabled, true);

  // No tracker token can be made before allowing auto-tracking, and turning
  // the public link on does not create one either.
  assert.equal((await dave.post('/api/tracker/token', { currentPassword: 'testpass123' })).status, 403);
  const share = await dave.post('/api/share', { currentPassword: 'testpass123' });
  assert.equal(share.status, 200);
  assert.equal(share.data.trackerToken, null);
  assert.equal(share.data.trackerTokenSet, false);

  // Allow it, make a token, then turn it off again: submissions are dropped.
  const allowed = await dave.patch('/api/account/privacy', { autoTracking: true });
  assert.equal(allowed.data.user.autoTracking, true);
  const token = (await dave.post('/api/tracker/token', { currentPassword: 'testpass123' })).data.trackerToken;
  assert.ok(token);
  const headers = { Authorization: `Bearer ${token}` };
  const entry = {
    entries: [{ kind: 'game', name: 'GTA 5', topic: 'Gaming', seconds: 600, startedAt: isoSecondsAgo(600) }],
  };
  assert.equal((await anon.post('/api/tracker/activity', entry, headers)).data.saved, 1);

  await dave.patch('/api/account/privacy', { autoTracking: false });
  const dropped = await anon.post('/api/tracker/activity', entry, headers);
  assert.equal(dropped.status, 200);
  assert.equal(dropped.data.saved, 0);
  assert.equal(dropped.data.autoTracking, false);
  const entries = (await dave.get('/api/activity')).data.entries;
  assert.equal(entries.filter((item) => item.name === 'GTA 5').length, 1);

  // Bad input is rejected; sounds toggle round-trips.
  assert.equal((await dave.patch('/api/account/privacy', { autoTracking: 'yes' })).status, 400);
  const quiet = await dave.patch('/api/account/privacy', { soundsEnabled: false });
  assert.equal(quiet.data.user.soundsEnabled, false);
});

test('browser-extension time takes priority over overlapping PC tracker time', async () => {
  const token = (await alice.post('/api/tracker/token', { currentPassword: 'testpass123' })).data.trackerToken;
  const headers = { Authorization: `Bearer ${token}` };
  // Use a window before the GTA entry so the two do not overlap.
  const start = isoSecondsAgo(7200);

  // PC tracker reports 120s on Chrome in that window.
  const pc = await anon.post(
    '/api/tracker/activity',
    {
      entries: [
        { kind: 'tool', name: 'Google Chrome', topic: 'Browsing', seconds: 120, startedAt: start, id: 'pc-chrome-0001' },
      ],
    },
    headers,
  );
  assert.equal(pc.data.saved, 1);

  // Extension reports 60s on a site inside the same window.
  const ext = await anon.post(
    '/api/tracker/activity',
    {
      entries: [{ site: 'docs.example.com', topic: 'docs.example.com', seconds: 60, startedAt: start, id: 'ext-site-0001' }],
    },
    headers,
  );
  assert.equal(ext.data.saved, 1);

  // A second PC report for the same window is fully overlapping and skipped.
  const pcAgain = await anon.post(
    '/api/tracker/activity',
    {
      entries: [
        { kind: 'tool', name: 'Google Chrome', topic: 'Browsing', seconds: 120, startedAt: start, id: 'pc-chrome-0002' },
      ],
    },
    headers,
  );
  assert.equal(pcAgain.data.saved, 0);
  assert.equal(pcAgain.data.skipped, 1);

  const entries = (await alice.get('/api/activity')).data.entries;
  const chrome = entries.filter((entry) => entry.name === 'Google Chrome' && entry.seconds === 60);
  const site = entries.filter((entry) => entry.name === 'docs.example.com');
  assert.ok(chrome.length >= 1, 'PC entry should be trimmed by the extension overlap');
  assert.equal(site.length, 1);
  assert.equal(site[0].kind, 'website');
  assert.equal(site[0].seconds, 60);
});

test('learning log: manual vs auto totals, delete one and delete all auto', async () => {
  const manual = await alice.post('/api/activity', {
    kind: 'tool',
    name: 'VS Code',
    topic: 'React hooks',
    minutes: 30,
  });
  assert.equal(manual.status, 201);
  assert.equal(manual.data.entry.source, 'manual');
  assert.equal(manual.data.entry.seconds, 1800);

  const summary = await alice.get('/api/activity/summary?range=week');
  assert.equal(summary.status, 200);
  assert.ok(summary.data.autoSeconds >= 3600 + 60 + 60);
  assert.ok(summary.data.manualSeconds >= 1800);
  assert.equal(summary.data.totalSeconds, summary.data.manualSeconds + summary.data.autoSeconds);
  const tool = summary.data.byName.find((item) => item.name === 'VS Code');
  assert.equal(tool.manualSeconds, 1800);
  assert.equal(tool.autoSeconds, 0);

  const entries = (await alice.get('/api/activity')).data.entries;
  const gta = entries.find((entry) => entry.name === 'GTA 5');
  const one = await alice.del(`/api/activity/${gta.id}`);
  assert.equal(one.status, 200);
  const afterOne = (await alice.get('/api/activity')).data.entries;
  assert.ok(!afterOne.some((entry) => entry.id === gta.id));

  const cleared = await alice.del('/api/activity/auto');
  assert.equal(cleared.status, 200);
  assert.ok(cleared.data.removed >= 2);
  const afterAll = (await alice.get('/api/activity')).data.entries;
  assert.ok(afterAll.every((entry) => entry.source === 'manual'));
  assert.ok(afterAll.some((entry) => entry.name === 'VS Code'));

  // Other users cannot delete it.
  const bobDel = await bob.del(`/api/activity/${manual.data.entry.id}`);
  assert.equal(bobDel.status, 404);
});

test('recorded learning time is immutable through API and database logic', async () => {
  const added = await alice.post('/api/activity', {
    kind: 'website',
    name: 'MDN',
    topic: 'CSS grid',
    minutes: 45,
    day: '2026-01-02',
  });
  assert.equal(added.status, 201);
  const entry = added.data.entry;
  assert.equal(entry.seconds, 2700);
  assert.equal(entry.day, '2026-01-02');

  for (const field of ['minutes', 'seconds', 'day', 'startedAt', 'endedAt', 'source']) {
    const attempt = await alice.patch(`/api/activity/${entry.id}`, {
      kind: 'website',
      name: 'MDN',
      topic: 'CSS grid',
      [field]: field === 'day' ? '2025-12-31' : field === 'source' ? 'tracker' : 999,
    });
    assert.equal(attempt.status, 400, `${field} must be rejected`);
    assert.match(attempt.data.error, /time cannot be changed/i);
  }

  const meta = await alice.patch(`/api/activity/${entry.id}`, {
    kind: 'book',
    name: 'MDN Docs',
    topic: 'CSS grid and flexbox',
  });
  assert.equal(meta.status, 200);
  assert.equal(meta.data.entry.kind, 'book');
  assert.equal(meta.data.entry.name, 'MDN Docs');
  assert.equal(meta.data.entry.seconds, 2700);
  assert.equal(meta.data.entry.day, '2026-01-02');

  // Another user cannot edit it.
  const bobEdit = await bob.patch(`/api/activity/${entry.id}`, {
    kind: 'other',
    name: 'Nope',
    topic: 'Nope',
  });
  assert.equal(bobEdit.status, 404);

  // Database trigger blocks direct edits of seconds and day.
  const db = new DatabaseSync(srv.dbPath);
  const frozen = /immutable|Recorded time cannot be changed/i;
  assert.throws(() => db.prepare('UPDATE activities SET seconds = 60 WHERE id = ?').run(entry.id), frozen);
  assert.throws(() => db.prepare("UPDATE activities SET day = '2020-01-01' WHERE id = ?").run(entry.id), frozen);
  const row = db.prepare('SELECT seconds, day, name FROM activities WHERE id = ?').get(entry.id);
  db.close();
  assert.equal(row.seconds, 2700);
  assert.equal(row.day, '2026-01-02');
  assert.equal(row.name, 'MDN Docs');

  // Creation validation: no negative, zero, huge or future entries.
  assert.equal((await alice.post('/api/activity', { name: 'X', topic: 'Y', minutes: 0 })).status, 400);
  assert.equal((await alice.post('/api/activity', { name: 'X', topic: 'Y', minutes: -5 })).status, 400);
  assert.equal((await alice.post('/api/activity', { name: 'X', topic: 'Y', minutes: 1000 })).status, 400);
  assert.equal(
    (await alice.post('/api/activity', { name: 'X', topic: 'Y', minutes: 10, day: '2999-01-01' })).status,
    400,
  );
});

test('tasks: add, rename, done, tracked time, isolation and limits', async () => {
  const added = await carol.post('/api/tasks', { title: 'Read chapter 1' });
  assert.equal(added.status, 201);
  const taskId = added.data.task.id;

  const renamed = await carol.patch(`/api/tasks/${taskId}`, { title: 'Read chapter 2' });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.data.task.title, 'Read chapter 2');

  assert.equal((await carol.patch(`/api/tasks/${taskId}`, { title: '   ' })).status, 400);
  assert.equal((await carol.patch(`/api/tasks/${taskId}`, {})).status, 400);

  // Other users cannot touch this task.
  assert.equal((await bob.patch(`/api/tasks/${taskId}`, { title: 'Mine now' })).status, 404);
  assert.equal((await bob.patch(`/api/tasks/${taskId}`, { done: true })).status, 404);
  assert.equal((await bob.del(`/api/tasks/${taskId}`)).status, 404);

  // Early-finished focus round adds its exact elapsed seconds to the task.
  const early = await carol.post('/api/sessions', { durationSeconds: 137, taskId });
  assert.equal(early.status, 201);
  assert.equal(early.data.session.durationSeconds, 137);
  const tasks = (await carol.get('/api/tasks')).data.tasks;
  assert.equal(tasks.find((task) => task.id === taskId).trackedSeconds, 137);

  // An instant second claim over the same minutes adds nothing: those
  // minutes are already credited (anti-farming union of intervals).
  const again = await carol.post('/api/sessions', { durationSeconds: 63, taskId });
  assert.equal(again.data.session.durationSeconds, 0);
  const tasks2 = (await carol.get('/api/tasks')).data.tasks;
  assert.equal(tasks2.find((task) => task.id === taskId).trackedSeconds, 137);

  // Impractical or negative focus entries are rejected.
  assert.equal((await carol.post('/api/sessions', { durationSeconds: 10 })).status, 400);
  assert.equal((await carol.post('/api/sessions', { durationSeconds: -100 })).status, 400);
  assert.equal((await carol.post('/api/sessions', { durationSeconds: 4 * 3600 + 1 })).status, 400);
  assert.equal((await carol.post('/api/sessions', { durationMinutes: 10 })).status, 400);

  const done = await carol.patch(`/api/tasks/${taskId}`, { done: true });
  assert.equal(done.status, 200);
  assert.equal(done.data.task.done, true);
  assert.equal(done.data.task.trackedSeconds, 137);

  const board = await carol.get('/api/leaderboard?range=today');
  const row = board.data.rows.find((item) => item.isMe);
  assert.ok(row.focusSeconds >= 137);
  assert.ok(row.tasksDone >= 1);

  const removed = await carol.del(`/api/tasks/${taskId}`);
  assert.equal(removed.status, 200);
});

test('leaderboard respects the hide-from-compare privacy setting', async () => {
  const update = await bob.patch('/api/profile', {
    username: 'bob',
    displayName: 'Bob',
    avatar: null,
    hideFromCompare: true,
  });
  assert.equal(update.status, 200);
  assert.equal(update.data.user.hideFromCompare, true);

  const board = await alice.get('/api/leaderboard?range=all');
  assert.equal(board.status, 200);
  assert.ok(board.data.rows.every((row) => row.username !== 'bob'));

  const showAgain = await bob.patch('/api/profile', {
    username: 'bob',
    displayName: 'Bob',
    avatar: null,
    hideFromCompare: false,
  });
  assert.equal(showAgain.data.user.hideFromCompare, false);
  const board2 = await alice.get('/api/leaderboard?range=all');
  assert.ok(board2.data.rows.some((row) => row.username === 'bob'));
});

test('public stats never expose chats, tasks, email, notes or tracker tokens', async () => {
  const secretTask = await alice.post('/api/tasks', { title: 'Secret thesis chapter notes' });
  assert.equal(secretTask.status, 201);

  const share = await alice.post('/api/share', { currentPassword: 'testpass123' });
  const shareToken = share.data.shareToken;
  assert.ok(shareToken);
  const trackerToken = (await alice.post('/api/tracker/token', { currentPassword: 'testpass123' })).data.trackerToken;

  const page = await anon.get(`/api/public/share/${shareToken}`);
  assert.equal(page.status, 200);
  const raw = JSON.stringify(page.data);
  assert.ok(!raw.includes('Secret thesis chapter notes'));
  assert.ok(!raw.includes('trackerToken'));
  assert.ok(!raw.includes(trackerToken));
  assert.ok(!raw.includes('password'));
  assert.ok(!('email' in page.data.profile));
  assert.ok(!('chat' in page.data));
  assert.ok(!('tasks' in page.data));
  assert.ok(typeof page.data.learning.autoSeconds === 'number');
  assert.ok(typeof page.data.learning.manualSeconds === 'number');
  assert.ok(page.data.recent.every((entry) => 'source' in entry));

  // Disable the link, then regenerate it: the old link stays dead.
  await alice.del('/api/share');
  assert.equal((await anon.get(`/api/public/share/${shareToken}`)).status, 404);
  const regen = await alice.post('/api/share', { currentPassword: 'testpass123' });
  assert.ok(regen.data.shareToken);
  assert.notEqual(regen.data.shareToken, shareToken);
  assert.equal((await anon.get(`/api/public/share/${shareToken}`)).status, 404);
  assert.equal((await anon.get(`/api/public/share/${regen.data.shareToken}`)).status, 200);
});

test('tracker token rotation and revocation invalidate the old token', async () => {
  const first = (await alice.post('/api/tracker/token', { currentPassword: 'testpass123' })).data.trackerToken;
  const rotated = (await alice.post('/api/tracker/token', { currentPassword: 'testpass123' })).data.trackerToken;
  assert.notEqual(first, rotated);

  const body = { entries: [{ kind: 'tool', name: 'Notepad', topic: 'Notepad', seconds: 30, id: 'rot-1-00000001' }] };
  assert.equal(
    (await anon.post('/api/tracker/activity', body, { Authorization: `Bearer ${first}` })).status,
    401,
  );
  assert.equal(
    (await anon.post('/api/tracker/activity', body, { Authorization: `Bearer ${rotated}` })).status,
    200,
  );

  const revoke = await alice.del('/api/tracker/token');
  assert.equal(revoke.status, 200);
  assert.equal(revoke.data.trackerTokenSet, false);
  const revokedBody = {
    entries: [{ kind: 'tool', name: 'Notepad', topic: 'Notepad', seconds: 30, id: 'rev-1-00000001' }],
  };
  assert.equal(
    (await anon.post('/api/tracker/activity', revokedBody, { Authorization: `Bearer ${rotated}` })).status,
    401,
  );

  const info = await alice.get('/api/share');
  assert.equal(info.data.trackerTokenSet, false);
  const fresh = await alice.post('/api/share', { currentPassword: 'testpass123' });
  assert.ok(fresh.data.trackerToken);
  assert.equal((await alice.get('/api/share')).data.trackerToken, undefined);
});

test('cross-site state-changing requests are rejected', async () => {
  const evil = await alice.post(
    '/api/tasks',
    { title: 'CSRF attempt' },
    { Origin: 'https://evil.example' },
  );
  assert.equal(evil.status, 403);

  const same = await alice.post(
    '/api/tasks',
    { title: 'Same origin task' },
    { Origin: srv.base },
  );
  assert.equal(same.status, 201);
});

test('voice config requires auth and returns STUN/TURN credentials', async () => {
  assert.equal((await anon.get('/api/voice/config')).status, 401);
  const res = await alice.get('/api/voice/config');
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.data.iceServers));
  assert.ok(res.data.iceServers[0].urls.some((url) => url.startsWith('stun:')));
});

test('voice config signs short-lived TURN credentials when a TURN secret is set', async () => {
  const turnServer = await startServer({
    TURN_URL: 'turn:turn.example.com:3478',
    TURN_SECRET: 'test-turn-secret',
    TURN_TTL_SECONDS: '600',
  });
  try {
    const client = createClient(turnServer.base);
    await client.register('turnuser', 'Turn User');
    const res = await client.get('/api/voice/config');
    assert.equal(res.status, 200);
    const turn = res.data.iceServers.find((item) => item.urls.some((url) => url.startsWith('turn:')));
    assert.ok(turn, 'TURN entry should be present');
    assert.match(turn.username, /^\d+:1$/);
    const expected = crypto
      .createHmac('sha1', 'test-turn-secret')
      .update(turn.username)
      .digest('base64');
    assert.equal(turn.credential, expected);
  } finally {
    await turnServer.stop();
  }
});

test('login attempts are rate limited', async () => {
  const client = createClient(srv.base);
  let last = null;
  for (let index = 0; index < 21; index += 1) {
    last = await client.post('/api/auth/login', { username: 'nobody_here', password: 'wrong-pass' });
  }
  assert.equal(last.status, 429);
});

test('oauth providers endpoint includes google, github and discord', async () => {
  const client = createClient(srv.base);
  const res = await client.get('/api/auth/providers');
  assert.equal(res.status, 200);
  assert.equal(typeof res.data.google, 'boolean');
  assert.equal(typeof res.data.github, 'boolean');
  assert.equal(typeof res.data.discord, 'boolean');
});

test('friends: request by unique @username, accept, list and remove', async () => {
  const alice = createClient(srv.base);
  const bob = createClient(srv.base);
  const aliceUser = await alice.register('alice_handle', 'Alice');
  const bobUser = await bob.register('bob_handle', 'Bob');
  assert.ok(aliceUser.id);
  assert.ok(bobUser.id);

  // Cannot add self
  const selfRes = await alice.post('/api/friends/request', { username: '@alice_handle' });
  assert.equal(selfRes.status, 400);

  // Alice sends request to Bob using @bob_handle
  const reqRes = await alice.post('/api/friends/request', { username: '@bob_handle' });
  assert.equal(reqRes.status, 200);
  assert.equal(reqRes.data.accepted, false);

  // Bob sees incoming request; Alice sees outgoing
  const bobList1 = await bob.get('/api/friends');
  assert.equal(bobList1.status, 200);
  assert.equal(bobList1.data.incoming.length, 1);
  assert.equal(bobList1.data.incoming[0].username, 'alice_handle');

  const aliceList1 = await alice.get('/api/friends');
  assert.equal(aliceList1.data.outgoing.length, 1);
  assert.equal(aliceList1.data.outgoing[0].username, 'bob_handle');

  // Bob accepts
  const acceptRes = await bob.post('/api/friends/respond', {
    userId: aliceUser.id,
    accept: true,
  });
  assert.equal(acceptRes.status, 200);

  // Both see each other in Friend List
  const aliceList2 = await alice.get('/api/friends');
  assert.equal(aliceList2.data.friends.length, 1);
  assert.equal(aliceList2.data.friends[0].username, 'bob_handle');

  const bobList2 = await bob.get('/api/friends');
  assert.equal(bobList2.data.friends.length, 1);
  assert.equal(bobList2.data.friends[0].username, 'alice_handle');

  // Alice removes Bob
  const delRes = await alice.del(`/api/friends/${bobUser.id}`);
  assert.equal(delRes.status, 200);

  const bobList3 = await bob.get('/api/friends');
  assert.equal(bobList3.data.friends.length, 0);
});
