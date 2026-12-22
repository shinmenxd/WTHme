import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Point the database module at a temp folder before importing it.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wthme-db-'));
process.env.DATA_DIR = dataDir;
let store;

before(async () => {
  store = await import('../server/db.js');
});

after(async () => {
  try {
    await store.db.close();
  } catch {
    // Already closed.
  }
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
  } catch {
    // Windows may still hold the file briefly.
  }
});

let userA;
let userB;
let userC;

test('day keys follow the local calendar across midnight', () => {
  assert.equal(store.dayKey(new Date(2026, 0, 5, 23, 59, 59)), '2026-01-05');
  assert.equal(store.dayKey(new Date(2026, 0, 6, 0, 0, 0)), '2026-01-06');
  assert.equal(store.dayKey(new Date(2026, 11, 31, 23, 59, 59)), '2026-12-31');
  assert.equal(store.dayKey(new Date(2027, 0, 1, 0, 0, 1)), '2027-01-01');
});

test('learning statistics split manual and auto time by day, tool and topic', async () => {
  userA = await store.createUser({ username: 'stata', displayName: 'Stat A', passwordHash: 'x' });
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1, 12, 0, 0);
  const todayKey = store.dayKey(today);
  const yesterdayKey = store.dayKey(yesterday);

  await store.createActivity(userA.id, {
    kind: 'tool',
    name: 'VS Code',
    topic: 'React state',
    seconds: 1800,
    day: todayKey,
    source: 'manual',
  });
  await store.createActivity(userA.id, {
    kind: 'course',
    name: 'freeCodeCamp',
    topic: 'React state',
    seconds: 900,
    day: yesterdayKey,
    source: 'manual',
  });
  await store.createActivity(userA.id, {
    kind: 'game',
    name: 'GTA 5',
    topic: 'Gaming',
    seconds: 3600,
    day: todayKey,
    source: 'tracker',
  });
  await store.createActivity(userA.id, {
    kind: 'website',
    name: 'mdn',
    topic: 'CSS grid',
    seconds: 600,
    day: todayKey,
    source: 'tracker',
  });

  const summary = await store.getActivitySummary(userA.id, 'week');
  assert.equal(summary.totalSeconds, 1800 + 900 + 3600 + 600);
  assert.equal(summary.manualSeconds, 2700);
  assert.equal(summary.autoSeconds, 4200);
  assert.equal(summary.entries, 4);

  const byDay = Object.fromEntries(summary.byDay.map((item) => [item.day, item.seconds]));
  assert.equal(byDay[todayKey], 6000);
  assert.equal(byDay[yesterdayKey], 900);

  const vsCode = summary.byName.find((item) => item.name === 'VS Code');
  assert.equal(vsCode.manualSeconds, 1800);
  assert.equal(vsCode.autoSeconds, 0);
  const gta = summary.byName.find((item) => item.name === 'GTA 5');
  assert.equal(gta.autoSeconds, 3600);
  assert.equal(gta.manualSeconds, 0);

  const react = summary.topics.find((item) => item.topic === 'React state');
  assert.equal(react.seconds, 2700);
  assert.equal(react.entries, 2);

  // The month range includes both days; manual and auto stay separated.
  const month = await store.getActivitySummary(userA.id, 'month');
  assert.equal(month.totalSeconds, summary.totalSeconds);
});

test('tracker token helpers store only a hash and revoke cleanly', async () => {
  const token = await store.createTrackerToken(userA.id);
  const found = await store.getUserByTrackerToken(token);
  assert.equal(Number(found.id), Number(userA.id));
  const row = await store.db.prepare('SELECT tracker_token, tracker_token_hash FROM users WHERE id = ?').get(userA.id);
  assert.equal(row.tracker_token, null);
  assert.notEqual(row.tracker_token_hash, token);
  assert.equal(await store.ensureTrackerToken(userA.id), null);
  await store.revokeTrackerToken(userA.id);
  assert.equal(await store.getUserByTrackerToken(token), null);
  assert.equal((await store.getShareInfo(userA.id)).trackerTokenSet, false);
});

test('task time totals, completion and focus-session limits', async () => {
  const task = await store.createTask(userA.id, 'Chapter 1');
  await store.logFocusSession(userA.id, task.id, 120);
  // A second claim over the same minutes is already credited: the union
  // of intervals counts, not the sum of claims.
  const overlapping = await store.logFocusSession(userA.id, task.id, 85);
  assert.equal(overlapping.durationSeconds, 0);
  assert.equal((await store.getTask(userA.id, task.id)).trackedSeconds, 120);

  // Impossibly large claims clamp to 4 hours, minus minutes already
  // credited inside that window.
  const huge = await store.logFocusSession(userA.id, task.id, 999_999);
  assert.equal(huge.durationSeconds, 4 * 60 * 60 - 120);
  const tiny = await store.logFocusSession(userA.id, null, -50);
  assert.equal(tiny.durationSeconds, 0);

  const renamed = await store.updateTaskTitle(userA.id, task.id, 'Chapter 1 and 2');
  assert.equal(renamed.title, 'Chapter 1 and 2');
  const done = await store.setTaskDone(userA.id, task.id, true);
  assert.equal(done.done, true);
  assert.ok(done.trackedSeconds >= 205);

  const dashboard = await store.getDashboard(userA.id);
  assert.ok(dashboard.todayFocusSeconds >= 205);
  assert.ok(dashboard.todaySessions >= 2);
  assert.ok(dashboard.todayTasksDone >= 1);
  assert.ok(dashboard.streak >= 1);
});

test('leaderboard totals by range and excludes users who opted out', async () => {
  userB = await store.createUser({ username: 'statb', displayName: 'Stat B', passwordHash: 'x' });
  userC = await store.createUser({ username: 'statc', displayName: 'Stat C', passwordHash: 'x' });
  // Use a mid-week reference date so "yesterday" stays in the same Monday-start week.
  const now = new Date(2026, 11, 23, 12, 0, 0);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12, 0, 0);
  const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 15, 12, 0, 0);

  await store.logFocusSession(userB.id, null, 600, now);
  await store.logFocusSession(userB.id, null, 300, yesterday);
  await store.logFocusSession(userB.id, null, 1200, lastMonth);
  await store.createTask(userB.id, 'Done today');
  await store.setTaskDone(userB.id, (await store.listTasks(userB.id))[0].id, true, now);

  await store.logFocusSession(userC.id, null, 900, now);
  await store.setUserPrivacy(userC.id, { hideFromCompare: true });

  const today = await store.getLeaderboard('today', now);
  const rowB = today.rows.find((row) => row.userId === Number(userB.id));
  assert.ok(rowB);
  assert.equal(rowB.focusSeconds, 600);
  assert.equal(rowB.sessions, 1);
  assert.equal(rowB.tasksDone, 1);

  const week = await store.getLeaderboard('week', now);
  assert.equal(week.rows.find((row) => row.userId === Number(userB.id)).focusSeconds, 900);

  const all = await store.getLeaderboard('all', now);
  assert.equal(all.rows.find((row) => row.userId === Number(userB.id)).focusSeconds, 2100);
  assert.ok(all.rows.every((row) => row.userId !== Number(userC.id)));
  assert.ok(today.rows.every((row) => row.userId !== Number(userC.id)));
});

test('clearAutoActivities removes only auto-tracked entries', async () => {
  const before = await store.listActivities(userA.id);
  const manualCount = before.filter((entry) => entry.source === 'manual').length;
  const removed = await store.clearAutoActivities(userA.id);
  assert.ok(removed >= 2);
  const afterList = await store.listActivities(userA.id);
  assert.equal(afterList.length, manualCount);
  assert.ok(afterList.every((entry) => entry.source === 'manual'));
});
