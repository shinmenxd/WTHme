import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, '..', 'data');

fs.mkdirSync(dataDir, { recursive: true });

export const db = new DatabaseSync(path.join(dataDir, 'study.db'));
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    avatar TEXT,
    email TEXT,
    google_id TEXT,
    github_id TEXT,
    share_token TEXT,
    tracker_token TEXT,
    tracker_token_hash TEXT,
    hide_from_compare INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS activities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'tool',
    name TEXT NOT NULL,
    topic TEXT NOT NULL,
    seconds INTEGER NOT NULL,
    day TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'manual',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    completed_at TEXT,
    completed_day TEXT
  );

  CREATE TABLE IF NOT EXISTS focus_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
    duration_minutes INTEGER NOT NULL,
    duration_seconds INTEGER NOT NULL DEFAULT 1500,
    ended_at TEXT NOT NULL,
    day TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS rooms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    recipient_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_tasks_user ON tasks(user_id);
  CREATE INDEX IF NOT EXISTS idx_focus_user_day ON focus_sessions(user_id, day);
  CREATE INDEX IF NOT EXISTS idx_focus_task ON focus_sessions(task_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
  CREATE INDEX IF NOT EXISTS idx_messages_group ON messages(recipient_id, id);
  CREATE INDEX IF NOT EXISTS idx_messages_dm ON messages(sender_id, recipient_id, id);
  CREATE INDEX IF NOT EXISTS idx_activities_user_day ON activities(user_id, day);

  CREATE TABLE IF NOT EXISTS tracker_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    activity_id INTEGER REFERENCES activities(id) ON DELETE SET NULL,
    source TEXT NOT NULL,
    name TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    ended_at INTEGER NOT NULL,
    seconds INTEGER NOT NULL,
    id_key TEXT,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_tracker_events_user_time ON tracker_events(user_id, started_at, ended_at);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_tracker_events_idem ON tracker_events(user_id, id_key) WHERE id_key IS NOT NULL;

  -- Recorded learning time cannot be changed after it is saved. Wrong time = delete and add again.
  CREATE TRIGGER IF NOT EXISTS activities_time_immutable
  BEFORE UPDATE OF seconds, day, source, user_id, created_at ON activities
  BEGIN
    SELECT RAISE(ABORT, 'Recorded time cannot be changed.');
  END;
`);

// Small, forward-only migrations for databases made by older builds.
const userColumns = db.prepare('PRAGMA table_info(users)').all().map((column) => column.name);
if (!userColumns.includes('avatar')) db.exec('ALTER TABLE users ADD COLUMN avatar TEXT');
if (!userColumns.includes('email')) db.exec('ALTER TABLE users ADD COLUMN email TEXT');
if (!userColumns.includes('google_id')) db.exec('ALTER TABLE users ADD COLUMN google_id TEXT');
if (!userColumns.includes('github_id')) db.exec('ALTER TABLE users ADD COLUMN github_id TEXT');
if (!userColumns.includes('share_token')) db.exec('ALTER TABLE users ADD COLUMN share_token TEXT');
if (!userColumns.includes('tracker_token')) db.exec('ALTER TABLE users ADD COLUMN tracker_token TEXT');
if (!userColumns.includes('tracker_token_hash')) db.exec('ALTER TABLE users ADD COLUMN tracker_token_hash TEXT');
if (!userColumns.includes('hide_from_compare')) {
  db.exec('ALTER TABLE users ADD COLUMN hide_from_compare INTEGER NOT NULL DEFAULT 0');
}
db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_id ON users(google_id) WHERE google_id IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_github_id ON users(github_id) WHERE github_id IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_tracker_token_hash ON users(tracker_token_hash) WHERE tracker_token_hash IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
`);

// Older builds stored tracker tokens as plain text. Move them to SHA-256 hashes.
const legacyTrackerTokens = db
  .prepare('SELECT id, tracker_token FROM users WHERE tracker_token IS NOT NULL')
  .all();
for (const row of legacyTrackerTokens) {
  if (row.tracker_token) {
    db.prepare('UPDATE users SET tracker_token_hash = ? WHERE id = ?').run(
      sha256Hex(row.tracker_token),
      row.id,
    );
  }
  db.prepare('UPDATE users SET tracker_token = NULL WHERE id = ?').run(row.id);
}

const focusColumns = db.prepare('PRAGMA table_info(focus_sessions)').all().map((column) => column.name);
if (!focusColumns.includes('duration_seconds')) {
  db.exec('ALTER TABLE focus_sessions ADD COLUMN duration_seconds INTEGER NOT NULL DEFAULT 1500');
}

// A real, ready-to-use room so a new group always has somewhere to meet.
const roomCount = db.prepare('SELECT COUNT(*) AS count FROM rooms').get();
if (Number(roomCount.count) === 0) {
  db.prepare('INSERT INTO rooms (name, created_by, created_at) VALUES (?, NULL, ?)').run(
    'Study Hall',
    new Date().toISOString(),
  );
}

export function dayKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function shiftDays(date, amount) {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  next.setDate(next.getDate() + amount);
  return next;
}

function weekStartKey(now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const daysSinceMonday = (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - daysSinceMonday);
  return dayKey(start);
}

/* ------------------------------- users ------------------------------- */

const USER_SELECT =
  'SELECT id, username, display_name, password_hash, avatar, email, google_id, github_id, share_token, tracker_token_hash, hide_from_compare, created_at FROM users';

export function getUserById(id) {
  return db.prepare(`${USER_SELECT} WHERE id = ?`).get(id);
}

export function getUserByUsername(username) {
  return db.prepare(`${USER_SELECT} WHERE username = ?`).get(username);
}

export function getUserByEmail(email) {
  return db.prepare(`${USER_SELECT} WHERE email = ? COLLATE NOCASE`).get(email);
}

export function getUserByOAuth(provider, providerId) {
  const column = provider === 'google' ? 'google_id' : 'github_id';
  return db.prepare(`${USER_SELECT} WHERE ${column} = ?`).get(String(providerId));
}

export function createOAuthUser({ username, displayName, email, provider, providerId, avatar }) {
  const column = provider === 'google' ? 'google_id' : 'github_id';
  const info = db
    .prepare(
      `INSERT INTO users (username, display_name, password_hash, avatar, email, ${column}, created_at)
       VALUES (?, ?, '', ?, ?, ?, ?)`,
    )
    .run(
      username,
      displayName,
      avatar ?? null,
      email ?? null,
      String(providerId),
      new Date().toISOString(),
    );
  return getUserById(Number(info.lastInsertRowid));
}

export function linkOAuth(userId, provider, providerId, email, avatar) {
  const column = provider === 'google' ? 'google_id' : 'github_id';
  db.prepare(
    `UPDATE users
     SET ${column} = ?, avatar = COALESCE(avatar, ?), email = COALESCE(email, ?)
     WHERE id = ?`,
  ).run(String(providerId), avatar ?? null, email ?? null, userId);
  return getUserById(userId);
}

export function createUser({ username, displayName, passwordHash }) {
  const info = db
    .prepare(
      'INSERT INTO users (username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?)',
    )
    .run(username, displayName, passwordHash, new Date().toISOString());
  return getUserById(Number(info.lastInsertRowid));
}

export function updateUserProfile(userId, { username, displayName, avatar }) {
  db.prepare('UPDATE users SET username = ?, display_name = ?, avatar = ? WHERE id = ?').run(
    username,
    displayName,
    avatar,
    userId,
  );
  return getUserById(userId);
}

export function setUserPrivacy(userId, { hideFromCompare }) {
  db.prepare('UPDATE users SET hide_from_compare = ? WHERE id = ?').run(
    hideFromCompare ? 1 : 0,
    userId,
  );
  return getUserById(userId);
}

export function getDirectoryUsers() {
  return db
    .prepare('SELECT id, username, display_name, avatar FROM users ORDER BY display_name COLLATE NOCASE ASC, id ASC')
    .all()
    .map((row) => ({
      userId: Number(row.id),
      username: row.username,
      displayName: row.display_name,
      avatar: row.avatar ?? null,
    }));
}

/* ------------------------------ sessions ----------------------------- */

export function createSession(tokenHash, userId, expiresAt) {
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
  ).run(tokenHash, userId, expiresAt, new Date().toISOString());
}

export function getUserBySession(tokenHash) {
  return db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.avatar, u.hide_from_compare
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .get(tokenHash, Date.now());
}

export function deleteSession(tokenHash) {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function deleteExpiredSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
}

/* ------------------------------- tasks ------------------------------- */

function taskOut(row) {
  return {
    id: Number(row.id),
    title: row.title,
    done: Boolean(row.done),
    createdAt: row.created_at,
    completedAt: row.completed_at ?? null,
    trackedSeconds: Number(row.tracked_seconds ?? 0),
  };
}

const TASK_SELECT = `
  SELECT t.*,
    COALESCE((SELECT SUM(fs.duration_seconds) FROM focus_sessions fs WHERE fs.task_id = t.id), 0) AS tracked_seconds
  FROM tasks t`;

export function listTasks(userId) {
  return db
    .prepare(`${TASK_SELECT} WHERE t.user_id = ? ORDER BY t.done ASC, t.id DESC`)
    .all(userId)
    .map(taskOut);
}

export function getTask(userId, taskId) {
  const row = db.prepare(`${TASK_SELECT} WHERE t.id = ? AND t.user_id = ?`).get(taskId, userId);
  return row ? taskOut(row) : null;
}

export function createTask(userId, title) {
  const info = db
    .prepare('INSERT INTO tasks (user_id, title, created_at) VALUES (?, ?, ?)')
    .run(userId, title, new Date().toISOString());
  return getTask(userId, Number(info.lastInsertRowid));
}

export function setTaskDone(userId, taskId, done, now = new Date()) {
  if (done) {
    db.prepare(
      `UPDATE tasks
       SET done = 1, completed_at = ?, completed_day = ?
       WHERE id = ? AND user_id = ?`,
    ).run(now.toISOString(), dayKey(now), taskId, userId);
  } else {
    db.prepare(
      `UPDATE tasks
       SET done = 0, completed_at = NULL, completed_day = NULL
       WHERE id = ? AND user_id = ?`,
    ).run(taskId, userId);
  }
  return getTask(userId, taskId);
}

export function updateTaskTitle(userId, taskId, title) {
  db.prepare('UPDATE tasks SET title = ? WHERE id = ? AND user_id = ?').run(title, taskId, userId);
  return getTask(userId, taskId);
}

export function removeTask(userId, taskId) {
  const info = db.prepare('DELETE FROM tasks WHERE id = ? AND user_id = ?').run(taskId, userId);
  return Number(info.changes) > 0;
}

/* --------------------------- focus sessions -------------------------- */

export function logFocusSession(userId, taskId, durationSeconds, endedAt = new Date()) {
  const seconds = Math.min(4 * 60 * 60, Math.max(60, Math.round(durationSeconds)));
  const minutes = Math.max(1, Math.round(seconds / 60));
  const info = db
    .prepare(
      `INSERT INTO focus_sessions (user_id, task_id, duration_minutes, duration_seconds, ended_at, day)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(userId, taskId ?? null, minutes, seconds, endedAt.toISOString(), dayKey(endedAt));
  return {
    id: Number(info.lastInsertRowid),
    durationSeconds: seconds,
    durationMinutes: minutes,
    endedAt: endedAt.toISOString(),
  };
}

export function getStreak(userId, now = new Date()) {
  const rows = db
    .prepare('SELECT DISTINCT day FROM focus_sessions WHERE user_id = ? ORDER BY day DESC')
    .all(userId);
  if (rows.length === 0) return 0;

  const days = new Set(rows.map((row) => row.day));
  const today = dayKey(now);
  const yesterday = dayKey(shiftDays(now, -1));

  let cursor;
  if (days.has(today)) {
    cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  } else if (days.has(yesterday)) {
    cursor = shiftDays(now, -1);
  } else {
    return 0;
  }

  let streak = 0;
  while (days.has(dayKey(cursor))) {
    streak += 1;
    cursor = shiftDays(cursor, -1);
  }
  return streak;
}

export function getDashboard(userId, now = new Date()) {
  const today = dayKey(now);
  const focus = db
    .prepare(
      `SELECT COALESCE(SUM(duration_seconds), 0) AS seconds, COUNT(*) AS sessions
       FROM focus_sessions WHERE user_id = ? AND day = ?`,
    )
    .get(userId, today);
  const tasks = db
    .prepare('SELECT COUNT(*) AS done FROM tasks WHERE user_id = ? AND done = 1 AND completed_day = ?')
    .get(userId, today);

  const todayFocusSeconds = Number(focus.seconds);
  return {
    todayFocusSeconds,
    todayFocusMinutes: Math.round(todayFocusSeconds / 60),
    todaySessions: Number(focus.sessions),
    todayTasksDone: Number(tasks.done),
    streak: getStreak(userId, now),
  };
}

export function getLeaderboard(range = 'week', now = new Date()) {
  const fromDay =
    range === 'today' ? dayKey(now) : range === 'week' ? weekStartKey(now) : '0000-00-00';

  const users = db
    .prepare('SELECT id, username, display_name, avatar FROM users WHERE hide_from_compare = 0 ORDER BY id ASC')
    .all();
  const focusRows = db
    .prepare(
      `SELECT user_id, COALESCE(SUM(duration_seconds), 0) AS seconds, COUNT(*) AS sessions
       FROM focus_sessions WHERE day >= ? GROUP BY user_id`,
    )
    .all(fromDay);
  const taskRows = db
    .prepare(
      `SELECT user_id, COUNT(*) AS done
       FROM tasks WHERE done = 1 AND completed_day >= ? GROUP BY user_id`,
    )
    .all(fromDay);

  const focusByUser = new Map(focusRows.map((row) => [Number(row.user_id), row]));
  const tasksByUser = new Map(taskRows.map((row) => [Number(row.user_id), row]));

  const rows = users.map((user) => {
    const userId = Number(user.id);
    const focus = focusByUser.get(userId);
    const tasks = tasksByUser.get(userId);
    const focusSeconds = Number(focus?.seconds ?? 0);
    return {
      userId,
      username: user.username,
      displayName: user.display_name,
      avatar: user.avatar ?? null,
      focusSeconds,
      focusMinutes: Math.round(focusSeconds / 60),
      sessions: Number(focus?.sessions ?? 0),
      tasksDone: Number(tasks?.done ?? 0),
      streak: getStreak(userId, now),
    };
  });

  rows.sort(
    (a, b) =>
      b.focusSeconds - a.focusSeconds ||
      b.tasksDone - a.tasksDone ||
      b.sessions - a.sessions ||
      a.displayName.localeCompare(b.displayName),
  );

  return { range, fromDay, rows };
}

export function getDailyStats(userId, days = 7, now = new Date()) {
  const count = Math.min(30, Math.max(1, Number(days) || 7));
  const first = shiftDays(now, -(count - 1));
  const firstDay = dayKey(first);

  const focusRows = db
    .prepare(
      `SELECT day, COALESCE(SUM(duration_seconds), 0) AS seconds, COUNT(*) AS sessions
       FROM focus_sessions WHERE user_id = ? AND day >= ? GROUP BY day`,
    )
    .all(userId, firstDay);
  const taskRows = db
    .prepare(
      `SELECT completed_day AS day, COUNT(*) AS done
       FROM tasks WHERE user_id = ? AND done = 1 AND completed_day >= ? GROUP BY completed_day`,
    )
    .all(userId, firstDay);

  const focusByDay = new Map(focusRows.map((row) => [row.day, row]));
  const tasksByDay = new Map(taskRows.map((row) => [row.day, row.done]));

  let totalSeconds = 0;
  const result = [];
  for (let index = 0; index < count; index += 1) {
    const day = dayKey(shiftDays(first, index));
    const focus = focusByDay.get(day);
    const seconds = Number(focus?.seconds ?? 0);
    totalSeconds += seconds;
    result.push({
      day,
      seconds,
      minutes: Math.round(seconds / 60),
      sessions: Number(focus?.sessions ?? 0),
      tasksDone: Number(tasksByDay.get(day) ?? 0),
    });
  }

  return { days: result, totalSeconds };
}

/* ------------------------------- rooms ------------------------------- */

function roomOut(row) {
  return {
    id: Number(row.id),
    name: row.name,
    createdBy: row.created_by == null ? null : Number(row.created_by),
    createdAt: row.created_at,
  };
}

export function listRooms() {
  return db
    .prepare('SELECT id, name, created_by, created_at FROM rooms ORDER BY id ASC')
    .all()
    .map(roomOut);
}

export function getRoom(roomId) {
  const row = db.prepare('SELECT id, name, created_by, created_at FROM rooms WHERE id = ?').get(roomId);
  return row ? roomOut(row) : null;
}

export function createRoom(name, createdBy) {
  const info = db
    .prepare('INSERT INTO rooms (name, created_by, created_at) VALUES (?, ?, ?)')
    .run(name, createdBy, new Date().toISOString());
  return getRoom(Number(info.lastInsertRowid));
}

/* ------------------------------ learning ----------------------------- */

export const ACTIVITY_KINDS = ['tool', 'website', 'course', 'book', 'game', 'other'];

function activityOut(row) {
  return {
    id: Number(row.id),
    kind: row.kind,
    name: row.name,
    topic: row.topic,
    seconds: Number(row.seconds),
    day: row.day,
    source: row.source,
    createdAt: row.created_at,
  };
}

export function createActivity(userId, { kind, name, topic, seconds, day, source = 'manual' }) {
  const safeKind = ACTIVITY_KINDS.includes(kind) ? kind : 'other';
  const info = db
    .prepare(
      `INSERT INTO activities (user_id, kind, name, topic, seconds, day, source, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      userId,
      safeKind,
      name,
      topic,
      Math.max(1, Math.round(seconds)),
      day,
      source === 'tracker' ? 'tracker' : 'manual',
      new Date().toISOString(),
    );
  return activityOut(db.prepare('SELECT * FROM activities WHERE id = ?').get(Number(info.lastInsertRowid)));
}

export function listActivities(userId, limit = 80) {
  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 80));
  return db
    .prepare('SELECT * FROM activities WHERE user_id = ? ORDER BY day DESC, id DESC LIMIT ?')
    .all(userId, safeLimit)
    .map(activityOut);
}

// Only metadata can change. seconds, day, source and created_at stay as recorded.
export function updateActivity(userId, activityId, { kind, name, topic }) {
  const existing = db
    .prepare('SELECT id FROM activities WHERE id = ? AND user_id = ?')
    .get(activityId, userId);
  if (!existing) return null;
  const safeKind = ACTIVITY_KINDS.includes(kind) ? kind : 'other';
  db.prepare('UPDATE activities SET kind = ?, name = ?, topic = ? WHERE id = ? AND user_id = ?').run(
    safeKind,
    name,
    topic,
    activityId,
    userId,
  );
  return activityOut(db.prepare('SELECT * FROM activities WHERE id = ?').get(activityId));
}

export function removeActivity(userId, activityId) {
  const info = db.prepare('DELETE FROM activities WHERE id = ? AND user_id = ?').run(activityId, userId);
  return Number(info.changes) > 0;
}

export function clearAutoActivities(userId) {
  const info = db
    .prepare("DELETE FROM activities WHERE user_id = ? AND source = 'tracker'")
    .run(userId);
  return Number(info.changes);
}

function addToMap(map, key, seconds, extra = {}) {
  const current = map.get(key) ?? { seconds: 0, entries: 0, ...extra };
  current.seconds += seconds;
  current.entries += 1;
  map.set(key, current);
}

function sortedTotals(map, labelKey) {
  return [...map.entries()]
    .map(([key, value]) => ({ [labelKey]: key, ...value }))
    .sort((a, b) => b.seconds - a.seconds || a[labelKey].localeCompare(b[labelKey]));
}

export function getActivitySummary(userId, range = 'week', now = new Date()) {
  const safeRange = ['week', 'month', 'all'].includes(range) ? range : 'week';
  const dayCount = safeRange === 'week' ? 7 : safeRange === 'month' ? 30 : null;
  const firstDay = dayCount ? shiftDays(now, -(dayCount - 1)) : null;
  const fromKey = firstDay ? dayKey(firstDay) : '0000-00-00';

  const rows = db
    .prepare(
      'SELECT kind, name, topic, seconds, day, source FROM activities WHERE user_id = ? AND day >= ? ORDER BY day DESC, id DESC',
    )
    .all(userId, fromKey);

  let totalSeconds = 0;
  let manualSeconds = 0;
  let autoSeconds = 0;
  const kindMap = new Map();
  const nameMap = new Map();
  const topicMap = new Map();
  const dayMap = new Map();

  for (const row of rows) {
    const seconds = Number(row.seconds);
    const isAuto = row.source === 'tracker';
    totalSeconds += seconds;
    if (isAuto) autoSeconds += seconds;
    else manualSeconds += seconds;
    addToMap(kindMap, row.kind, seconds);
    const nameKey = row.name.toLowerCase();
    const nameEntry = nameMap.get(nameKey) ?? {
      name: row.name,
      kind: row.kind,
      seconds: 0,
      manualSeconds: 0,
      autoSeconds: 0,
      entries: 0,
    };
    nameEntry.seconds += seconds;
    if (isAuto) nameEntry.autoSeconds += seconds;
    else nameEntry.manualSeconds += seconds;
    nameEntry.entries += 1;
    nameMap.set(nameKey, nameEntry);
    const topicKey = row.topic.toLowerCase();
    const topicEntry = topicMap.get(topicKey) ?? { topic: row.topic, seconds: 0, entries: 0 };
    topicEntry.seconds += seconds;
    topicEntry.entries += 1;
    topicEntry.topic = row.topic;
    topicMap.set(topicKey, topicEntry);
    const bucket = safeRange === 'all' ? row.day.slice(0, 7) : row.day;
    dayMap.set(bucket, (dayMap.get(bucket) ?? 0) + seconds);
  }

  const byKind = sortedTotals(kindMap, 'kind');
  const byName = [...nameMap.values()]
    .sort((a, b) => b.seconds - a.seconds || a.name.localeCompare(b.name))
    .slice(0, 12);
  const topics = [...topicMap.values()]
    .sort((a, b) => b.seconds - a.seconds || a.topic.localeCompare(b.topic))
    .slice(0, 12);

  let byDay = [];
  if (safeRange === 'all') {
    byDay = [...dayMap.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(-12)
      .map(([day, seconds]) => ({ day, seconds }));
  } else {
    for (let index = 0; index < dayCount; index += 1) {
      const day = dayKey(shiftDays(firstDay, index));
      byDay.push({ day, seconds: dayMap.get(day) ?? 0 });
    }
  }

  return {
    range: safeRange,
    totalSeconds,
    manualSeconds,
    autoSeconds,
    entries: rows.length,
    toolsCount: nameMap.size,
    topicsCount: topicMap.size,
    byKind,
    byName,
    topics,
    byDay,
  };
}

/* --------------------------- share and tracker ----------------------- */

export function getShareInfo(userId) {
  const row = db
    .prepare('SELECT share_token, tracker_token_hash FROM users WHERE id = ?')
    .get(userId);
  return {
    shareToken: row?.share_token ?? null,
    trackerTokenSet: Boolean(row?.tracker_token_hash),
  };
}

export function ensureShareToken(userId) {
  const current = getShareInfo(userId).shareToken;
  if (current) return current;
  const token = crypto.randomBytes(12).toString('base64url');
  db.prepare('UPDATE users SET share_token = ? WHERE id = ?').run(token, userId);
  return token;
}

export function disableShare(userId) {
  db.prepare('UPDATE users SET share_token = NULL WHERE id = ?').run(userId);
  return getShareInfo(userId);
}

// Tracker tokens are shown once and stored only as a SHA-256 hash.
export function createTrackerToken(userId) {
  const token = crypto.randomBytes(18).toString('base64url');
  db.prepare('UPDATE users SET tracker_token_hash = ?, tracker_token = NULL WHERE id = ?').run(
    sha256Hex(token),
    userId,
  );
  return token;
}

/** Returns a new plain-text token only when none was set yet, else null. */
export function ensureTrackerToken(userId) {
  if (getShareInfo(userId).trackerTokenSet) return null;
  return createTrackerToken(userId);
}

export function rotateTrackerToken(userId) {
  return createTrackerToken(userId);
}

export function revokeTrackerToken(userId) {
  db.prepare('UPDATE users SET tracker_token_hash = NULL WHERE id = ?').run(userId);
}

export function getUserByTrackerToken(token) {
  if (typeof token !== 'string' || token.length < 16) return null;
  return db.prepare(`${USER_SELECT} WHERE tracker_token_hash = ?`).get(sha256Hex(token)) ?? null;
}

/* ------------------------ tracker ingest helpers --------------------- */

export function trackerIdExists(userId, idKey) {
  if (!idKey) return false;
  return Boolean(
    db.prepare('SELECT 1 AS found FROM tracker_events WHERE user_id = ? AND id_key = ?').get(userId, idKey),
  );
}

function overlappingTrackerEvents(userId, startMs, endMs) {
  return db
    .prepare(
      'SELECT * FROM tracker_events WHERE user_id = ? AND ended_at > ? AND started_at < ?',
    )
    .all(userId, startMs, endMs);
}

/** Seconds of already-tracked time inside the given window. */
export function trackerOverlapSeconds(userId, startMs, endMs) {
  let overlapMs = 0;
  for (const row of overlappingTrackerEvents(userId, startMs, endMs)) {
    overlapMs += Math.max(0, Math.min(endMs, Number(row.ended_at)) - Math.max(startMs, Number(row.started_at)));
  }
  return Math.round(overlapMs / 1000);
}

/**
 * Browser-extension time wins over PC-tracker browser time.
 * Removes the overlapping portion from PC tracker entries.
 */
export function trimPcTrackerOverlap(userId, startMs, endMs) {
  const rows = db
    .prepare(
      "SELECT * FROM tracker_events WHERE user_id = ? AND source = 'pc' AND ended_at > ? AND started_at < ?",
    )
    .all(userId, startMs, endMs);
  let removedSeconds = 0;
  for (const row of rows) {
    const overlapMs = Math.max(
      0,
      Math.min(endMs, Number(row.ended_at)) - Math.max(startMs, Number(row.started_at)),
    );
    const overlapSec = Math.round(overlapMs / 1000);
    if (overlapSec <= 0) continue;
    if (row.activity_id != null) {
      const activity = db
        .prepare('SELECT * FROM activities WHERE id = ? AND user_id = ?')
        .get(row.activity_id, userId);
      if (activity) {
        const left = Number(activity.seconds) - overlapSec;
        if (left >= 5) {
          // Re-insert with the smaller time; the immutable trigger blocks direct edits.
          db.prepare('DELETE FROM activities WHERE id = ? AND user_id = ?').run(activity.id, userId);
          const replacement = createActivity(userId, {
            kind: activity.kind,
            name: activity.name,
            topic: activity.topic,
            seconds: left,
            day: activity.day,
            source: 'tracker',
          });
          // Keep the non-overlapping part of the PC window so later reports
          // cannot count that time twice. Extension time wins.
          const rowStart = Number(row.started_at);
          const rowEnd = Number(row.ended_at);
          const afterMs = rowEnd - endMs;
          const beforeMs = startMs - rowStart;
          let newStart;
          let newEnd;
          if (afterMs >= beforeMs && afterMs > 0) {
            newStart = Math.max(rowStart, endMs);
            newEnd = rowEnd;
          } else {
            newStart = rowStart;
            newEnd = Math.min(rowEnd, startMs);
          }
          if (newEnd - newStart > 0) {
            db.prepare(
              'UPDATE tracker_events SET activity_id = ?, started_at = ?, ended_at = ?, seconds = ? WHERE id = ?',
            ).run(replacement.id, newStart, newEnd, left, row.id);
            continue;
          }
        } else {
          db.prepare('DELETE FROM activities WHERE id = ? AND user_id = ?').run(activity.id, userId);
        }
      }
    }
    db.prepare('DELETE FROM tracker_events WHERE id = ?').run(row.id);
    removedSeconds += overlapSec;
  }
  return removedSeconds;
}

export function recordTrackerEvent({ userId, activityId, source, name, startedAt, endedAt, seconds, idKey }) {
  db.prepare(
    `INSERT INTO tracker_events (user_id, activity_id, source, name, started_at, ended_at, seconds, id_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    userId,
    activityId ?? null,
    source === 'pc' ? 'pc' : 'extension',
    name,
    startedAt,
    endedAt,
    seconds,
    idKey || null,
    new Date().toISOString(),
  );
}

export function getPublicShare(token, now = new Date()) {
  if (typeof token !== 'string' || token.length < 8) return null;
  const user = db
    .prepare(
      'SELECT id, username, display_name, avatar, created_at FROM users WHERE share_token = ?',
    )
    .get(token);
  if (!user) return null;
  const userId = Number(user.id);

  const focusTotal = db
    .prepare('SELECT COALESCE(SUM(duration_seconds), 0) AS seconds, COUNT(*) AS sessions FROM focus_sessions WHERE user_id = ?')
    .get(userId);
  const tasksDone = db
    .prepare('SELECT COUNT(*) AS done FROM tasks WHERE user_id = ? AND done = 1')
    .get(userId);
  const weekStart = shiftDays(now, -6);
  const weekKey = dayKey(weekStart);
  const weekRows = db
    .prepare(
      `SELECT day, COALESCE(SUM(duration_seconds), 0) AS seconds
       FROM focus_sessions WHERE user_id = ? AND day >= ? GROUP BY day`,
    )
    .all(userId, weekKey);
  const weekMap = new Map(weekRows.map((row) => [row.day, Number(row.seconds)]));
  let weekSeconds = 0;
  const weekByDay = [];
  for (let index = 0; index < 7; index += 1) {
    const day = dayKey(shiftDays(weekStart, index));
    const seconds = weekMap.get(day) ?? 0;
    weekSeconds += seconds;
    weekByDay.push({ day, seconds });
  }

  const learning = getActivitySummary(userId, 'all', now);
  const recent = db
    .prepare('SELECT * FROM activities WHERE user_id = ? ORDER BY day DESC, id DESC LIMIT 12')
    .all(userId)
    .map(activityOut);

  return {
    profile: {
      displayName: user.display_name,
      username: user.username,
      avatar: user.avatar ?? null,
      joinedAt: user.created_at,
    },
    focus: {
      totalSeconds: Number(focusTotal.seconds),
      sessions: Number(focusTotal.sessions),
      tasksDone: Number(tasksDone.done),
      streak: getStreak(userId, now),
      weekSeconds,
      weekByDay,
    },
    learning: {
      totalSeconds: learning.totalSeconds,
      manualSeconds: learning.manualSeconds,
      autoSeconds: learning.autoSeconds,
      entries: learning.entries,
      toolsCount: learning.toolsCount,
      byKind: learning.byKind,
      byName: learning.byName.slice(0, 8),
      topics: learning.topics.slice(0, 8),
      byDay: learning.byDay,
    },
    recent,
  };
}

/* ------------------------------ messages ----------------------------- */

function messageOut(row) {
  return {
    id: Number(row.id),
    senderId: Number(row.sender_id),
    senderName: row.display_name,
    senderAvatar: row.avatar ?? null,
    recipientId: row.recipient_id == null ? null : Number(row.recipient_id),
    body: row.body,
    createdAt: row.created_at,
  };
}

export function createMessage(senderId, recipientId, body) {
  const info = db
    .prepare('INSERT INTO messages (sender_id, recipient_id, body, created_at) VALUES (?, ?, ?, ?)')
    .run(senderId, recipientId ?? null, body, new Date().toISOString());
  const row = db
    .prepare(
      `SELECT m.*, u.display_name, u.avatar
       FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?`,
    )
    .get(Number(info.lastInsertRowid));
  return messageOut(row);
}

export function listMessages(userId, recipientId = null, limit = 100) {
  if (recipientId == null) {
    return db
      .prepare(
        `SELECT * FROM (
           SELECT m.*, u.display_name, u.avatar
           FROM messages m JOIN users u ON u.id = m.sender_id
           WHERE m.recipient_id IS NULL
           ORDER BY m.id DESC LIMIT ?
         ) ORDER BY id ASC`,
      )
      .all(limit)
      .map(messageOut);
  }

  return db
    .prepare(
      `SELECT * FROM (
         SELECT m.*, u.display_name, u.avatar
         FROM messages m JOIN users u ON u.id = m.sender_id
         WHERE (m.sender_id = ? AND m.recipient_id = ?)
            OR (m.sender_id = ? AND m.recipient_id = ?)
         ORDER BY m.id DESC LIMIT ?
       ) ORDER BY id ASC`,
    )
    .all(userId, recipientId, recipientId, userId, limit)
    .map(messageOut);
}
