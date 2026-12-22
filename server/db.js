import crypto from 'node:crypto';
import { db, dialect, isPostgres, transaction } from './database.js';
import {
  DEFAULT_TIMEZONE,
  dayKey as localDayKey,
  dayKeyInTimeZone,
  isValidTimeZone,
  shiftDayKey,
  weekStartKeyOfDay,
} from './time.js';

export { db, dialect, isPostgres, transaction };

/** Health/readiness probe that works on both engines. */
export async function pingDatabase() {
  return db.ping();
}

const SQLITE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    avatar TEXT,
    email TEXT,
    google_id TEXT,
    github_id TEXT,
    discord_id TEXT,
    share_token TEXT,
    tracker_token TEXT,
    tracker_token_hash TEXT,
    hide_from_compare INTEGER NOT NULL DEFAULT 0,
    auto_tracking INTEGER,
    share_activity INTEGER,
    sounds_enabled INTEGER NOT NULL DEFAULT 1,
    timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    email_verified INTEGER NOT NULL DEFAULT 0,
    email_verify_token_hash TEXT,
    email_verify_expires_at INTEGER,
    password_reset_token_hash TEXT,
    password_reset_expires_at INTEGER,
    role TEXT NOT NULL DEFAULT 'user',
    suspended_until TEXT,
    suspended_reason TEXT,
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
    created_at TEXT NOT NULL,
    public_id TEXT,
    user_agent TEXT,
    ip TEXT,
    last_seen_at TEXT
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
    day TEXT NOT NULL,
    idem_key TEXT,
    room_id INTEGER REFERENCES rooms(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS rooms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    visibility TEXT NOT NULL DEFAULT 'public',
    owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    timer_status TEXT NOT NULL DEFAULT 'idle',
    timer_phase TEXT NOT NULL DEFAULT 'focus',
    timer_duration_seconds INTEGER NOT NULL DEFAULT 1500,
    timer_elapsed_ms INTEGER NOT NULL DEFAULT 0,
    timer_started_at INTEGER,
    timer_run_id TEXT,
    timer_round INTEGER NOT NULL DEFAULT 0,
    focus_seconds INTEGER NOT NULL DEFAULT 1500,
    short_break_seconds INTEGER NOT NULL DEFAULT 300,
    long_break_seconds INTEGER NOT NULL DEFAULT 900,
    long_break_every INTEGER NOT NULL DEFAULT 4,
    timer_updated_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS room_members (
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'member',
    joined_at TEXT NOT NULL,
    banned INTEGER NOT NULL DEFAULT 0,
    banned_at TEXT,
    banned_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    ban_reason TEXT,
    PRIMARY KEY (room_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS room_invites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    expires_at INTEGER,
    max_uses INTEGER,
    uses INTEGER NOT NULL DEFAULT 0,
    revoked_at TEXT
  );

  CREATE TABLE IF NOT EXISTS room_timer_participants (
    run_id TEXT NOT NULL,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    joined_at TEXT NOT NULL,
    PRIMARY KEY (run_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    recipient_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    room_id INTEGER REFERENCES rooms(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL,
    deleted_at TEXT,
    deleted_by INTEGER REFERENCES users(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS user_blocks (
    blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (blocker_id, blocked_id)
  );

  CREATE TABLE IF NOT EXISTS friendships (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    friend_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(user_id, friend_id)
  );

  CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reporter_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    details TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    created_at TEXT NOT NULL,
    reviewed_at TEXT,
    reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    resolution TEXT
  );

  CREATE TABLE IF NOT EXISTS moderation_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    admin_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT,
    notes TEXT,
    created_at TEXT NOT NULL
  );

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
`;

// Postgres schema: same tables/columns as SQLite, with identity ids and
// BIGINT for epoch-millisecond columns. Fresh Neon databases get the full
// current shape in one go; the ensureColumn migrations below still run so
// an older Postgres database would be brought forward the same way.
const POSTGRES_SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    username TEXT NOT NULL,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    avatar TEXT,
    email TEXT,
    google_id TEXT,
    github_id TEXT,
    discord_id TEXT,
    share_token TEXT,
    share_token_hash TEXT,
    share_token_expires_at BIGINT,
    tracker_token TEXT,
    tracker_token_hash TEXT,
    hide_from_compare INTEGER NOT NULL DEFAULT 0,
    auto_tracking INTEGER,
    share_activity INTEGER,
    sounds_enabled INTEGER NOT NULL DEFAULT 1,
    timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    email_verified INTEGER NOT NULL DEFAULT 0,
    email_verify_token_hash TEXT,
    email_verify_expires_at BIGINT,
    password_reset_token_hash TEXT,
    password_reset_expires_at BIGINT,
    role TEXT NOT NULL DEFAULT 'user',
    suspended_until TEXT,
    suspended_reason TEXT,
    password_set_at BIGINT,
    email_verified_at BIGINT,
    created_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_unique ON users(lower(username));

  CREATE TABLE IF NOT EXISTS activities (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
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
    expires_at BIGINT NOT NULL,
    created_at TEXT NOT NULL,
    public_id TEXT,
    user_agent TEXT,
    ip TEXT,
    last_seen_at TEXT
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    completed_at TEXT,
    completed_day TEXT
  );

  CREATE TABLE IF NOT EXISTS rooms (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    name TEXT NOT NULL,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    visibility TEXT NOT NULL DEFAULT 'public',
    owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    timer_status TEXT NOT NULL DEFAULT 'idle',
    timer_phase TEXT NOT NULL DEFAULT 'focus',
    timer_duration_seconds INTEGER NOT NULL DEFAULT 1500,
    timer_elapsed_ms BIGINT NOT NULL DEFAULT 0,
    timer_started_at BIGINT,
    timer_run_id TEXT,
    timer_round INTEGER NOT NULL DEFAULT 0,
    focus_seconds INTEGER NOT NULL DEFAULT 1500,
    short_break_seconds INTEGER NOT NULL DEFAULT 300,
    long_break_seconds INTEGER NOT NULL DEFAULT 900,
    long_break_every INTEGER NOT NULL DEFAULT 4,
    timer_updated_at BIGINT
  );

  CREATE TABLE IF NOT EXISTS focus_sessions (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
    duration_minutes INTEGER NOT NULL,
    duration_seconds INTEGER NOT NULL DEFAULT 1500,
    ended_at TEXT NOT NULL,
    day TEXT NOT NULL,
    idem_key TEXT,
    room_id INTEGER REFERENCES rooms(id) ON DELETE SET NULL,
    started_at TEXT
  );

  CREATE TABLE IF NOT EXISTS room_members (
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'member',
    joined_at TEXT NOT NULL,
    banned INTEGER NOT NULL DEFAULT 0,
    banned_at TEXT,
    banned_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    ban_reason TEXT,
    ban_only INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (room_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS room_invites (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    expires_at BIGINT,
    max_uses INTEGER,
    uses INTEGER NOT NULL DEFAULT 0,
    revoked_at TEXT
  );

  CREATE TABLE IF NOT EXISTS room_timer_participants (
    run_id TEXT NOT NULL,
    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    joined_at TEXT NOT NULL,
    present_ms BIGINT NOT NULL DEFAULT 0,
    segment_started_elapsed_ms BIGINT,
    PRIMARY KEY (run_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    recipient_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    room_id INTEGER REFERENCES rooms(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL,
    deleted_at TEXT,
    deleted_by INTEGER REFERENCES users(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS user_blocks (
    blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (blocker_id, blocked_id)
  );

  CREATE TABLE IF NOT EXISTS friendships (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    friend_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(user_id, friend_id)
  );

  CREATE TABLE IF NOT EXISTS reports (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    reporter_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    details TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    created_at TEXT NOT NULL,
    reviewed_at TEXT,
    reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    resolution TEXT
  );

  CREATE TABLE IF NOT EXISTS moderation_log (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    admin_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT,
    notes TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tracker_events (
    id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    activity_id INTEGER REFERENCES activities(id) ON DELETE SET NULL,
    source TEXT NOT NULL,
    name TEXT NOT NULL,
    started_at BIGINT NOT NULL,
    ended_at BIGINT NOT NULL,
    seconds INTEGER NOT NULL,
    id_key TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS account_confirmations (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL,
    expires_at BIGINT NOT NULL,
    created_at BIGINT NOT NULL
  );
`;

await db.exec(isPostgres ? POSTGRES_SCHEMA : SQLITE_SCHEMA);

// Indexes that depend on columns added by the forward migrations below are
// created after those migrations run.

// Small, forward-only migrations for databases made by older builds.
async function ensureColumn(table, column, definition) {
  const columns = await db.columns(table);
  if (columns.includes(column)) return;
  const type = isPostgres ? definition.replace(/\bINTEGER\b/g, 'BIGINT') : definition;
  await db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}

await ensureColumn('users', 'avatar', 'TEXT');
await ensureColumn('users', 'email', 'TEXT');
await ensureColumn('users', 'google_id', 'TEXT');
await ensureColumn('users', 'github_id', 'TEXT');
await ensureColumn('users', 'discord_id', 'TEXT');
await ensureColumn('users', 'share_token', 'TEXT');
await ensureColumn('users', 'share_token_hash', 'TEXT');
await ensureColumn('users', 'share_token_expires_at', 'INTEGER');
await ensureColumn('users', 'tracker_token', 'TEXT');
await ensureColumn('users', 'tracker_token_hash', 'TEXT');
await ensureColumn('users', 'hide_from_compare', 'INTEGER NOT NULL DEFAULT 0');
// Consent prefs. auto_tracking / share_activity stay NULL until the user
// answers the permission prompt: NULL = not asked, 0 = declined, 1 = allowed.
await ensureColumn('users', 'auto_tracking', 'INTEGER');
await ensureColumn('users', 'share_activity', 'INTEGER');
await ensureColumn('users', 'sounds_enabled', 'INTEGER NOT NULL DEFAULT 1');
await ensureColumn('users', 'timezone', "TEXT NOT NULL DEFAULT 'Asia/Kolkata'");
await ensureColumn('users', 'email_verified', 'INTEGER NOT NULL DEFAULT 0');
await ensureColumn('users', 'email_verify_token_hash', 'TEXT');
await ensureColumn('users', 'email_verify_expires_at', 'INTEGER');
await ensureColumn('users', 'password_reset_token_hash', 'TEXT');
await ensureColumn('users', 'password_reset_expires_at', 'INTEGER');
await ensureColumn('users', 'role', "TEXT NOT NULL DEFAULT 'user'");
await ensureColumn('users', 'suspended_until', 'TEXT');
await ensureColumn('users', 'suspended_reason', 'TEXT');
// When the current password was set vs when the email was verified. An
// OAuth link must not keep a password that predates email verification:
// a squatter can register someone else's email, and even if the owner is
// tricked into verifying it, that password was never the owner's proof.
await ensureColumn('users', 'password_set_at', 'INTEGER');
await ensureColumn('users', 'email_verified_at', 'INTEGER');

await db.exec(`
  CREATE TABLE IF NOT EXISTS account_confirmations (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_account_confirmations_user
    ON account_confirmations(user_id, purpose);
`);

await ensureColumn('sessions', 'public_id', 'TEXT');
await ensureColumn('sessions', 'user_agent', 'TEXT');
await ensureColumn('sessions', 'ip', 'TEXT');
await ensureColumn('sessions', 'last_seen_at', 'TEXT');

await ensureColumn('focus_sessions', 'duration_seconds', 'INTEGER NOT NULL DEFAULT 1500');
await ensureColumn('focus_sessions', 'idem_key', 'TEXT');
await ensureColumn('focus_sessions', 'room_id', 'INTEGER REFERENCES rooms(id) ON DELETE SET NULL');
// Actual credited interval start. Older rows have NULL and their start is
// derived as ended_at - duration_seconds. Overlap checks use this so the
// same minutes cannot be credited twice (personal + stopwatch + room).
await ensureColumn('focus_sessions', 'started_at', 'TEXT');

await ensureColumn('rooms', 'visibility', "TEXT NOT NULL DEFAULT 'public'");
await ensureColumn('rooms', 'owner_id', 'INTEGER REFERENCES users(id) ON DELETE SET NULL');
await ensureColumn('rooms', 'timer_status', "TEXT NOT NULL DEFAULT 'idle'");
await ensureColumn('rooms', 'timer_phase', "TEXT NOT NULL DEFAULT 'focus'");
await ensureColumn('rooms', 'timer_duration_seconds', 'INTEGER NOT NULL DEFAULT 1500');
await ensureColumn('rooms', 'timer_elapsed_ms', 'INTEGER NOT NULL DEFAULT 0');
await ensureColumn('rooms', 'timer_started_at', 'INTEGER');
await ensureColumn('rooms', 'timer_run_id', 'TEXT');
await ensureColumn('rooms', 'timer_round', 'INTEGER NOT NULL DEFAULT 0');
await ensureColumn('rooms', 'focus_seconds', 'INTEGER NOT NULL DEFAULT 1500');
await ensureColumn('rooms', 'short_break_seconds', 'INTEGER NOT NULL DEFAULT 300');
await ensureColumn('rooms', 'long_break_seconds', 'INTEGER NOT NULL DEFAULT 900');
await ensureColumn('rooms', 'long_break_every', 'INTEGER NOT NULL DEFAULT 4');
await ensureColumn('rooms', 'timer_updated_at', 'INTEGER');

await ensureColumn('messages', 'room_id', 'INTEGER REFERENCES rooms(id) ON DELETE CASCADE');
await ensureColumn('messages', 'deleted_at', 'TEXT');
await ensureColumn('messages', 'deleted_by', 'INTEGER REFERENCES users(id) ON DELETE SET NULL');
await ensureColumn('room_timer_participants', 'present_ms', 'INTEGER NOT NULL DEFAULT 0');
await ensureColumn('room_timer_participants', 'segment_started_elapsed_ms', 'INTEGER');
// 1 = row exists only to record a ban of a non-member; unbanning must
// delete it again instead of silently granting room membership.
await ensureColumn('room_members', 'ban_only', 'INTEGER NOT NULL DEFAULT 0');

await db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_id ON users(google_id) WHERE google_id IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_github_id ON users(github_id) WHERE github_id IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_discord_id ON users(discord_id) WHERE discord_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_friendships_friend ON friendships(friend_id, status);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_tracker_token_hash ON users(tracker_token_hash) WHERE tracker_token_hash IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_verify ON users(email_verify_token_hash) WHERE email_verify_token_hash IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_password_reset ON users(password_reset_token_hash) WHERE password_reset_token_hash IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_tasks_user ON tasks(user_id);
  CREATE INDEX IF NOT EXISTS idx_focus_user_day ON focus_sessions(user_id, day);
  CREATE INDEX IF NOT EXISTS idx_focus_task ON focus_sessions(task_id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_focus_idem ON focus_sessions(user_id, idem_key) WHERE idem_key IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
  CREATE INDEX IF NOT EXISTS idx_sessions_public ON sessions(public_id);
  CREATE INDEX IF NOT EXISTS idx_messages_group ON messages(recipient_id, id);
  CREATE INDEX IF NOT EXISTS idx_messages_dm ON messages(sender_id, recipient_id, id);
  CREATE INDEX IF NOT EXISTS idx_messages_room ON messages(room_id, id);
  CREATE INDEX IF NOT EXISTS idx_activities_user_day ON activities(user_id, day);
  CREATE INDEX IF NOT EXISTS idx_tracker_events_user_time ON tracker_events(user_id, started_at, ended_at);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_tracker_events_idem ON tracker_events(user_id, id_key) WHERE id_key IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_room_members_user ON room_members(user_id);
  CREATE INDEX IF NOT EXISTS idx_room_invites_room ON room_invites(room_id);
  CREATE INDEX IF NOT EXISTS idx_blocks_blocked ON user_blocks(blocked_id);
  CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_share_token_hash ON users(share_token_hash) WHERE share_token_hash IS NOT NULL;
`);

// One account per email address (case-insensitive). Older databases could
// contain duplicate claims because the email index used to be non-unique;
// keep the verified claim (then the oldest account) and clear the rest so
// startup never fails and an unverified claim cannot block the real owner.
{
  const duplicates = await db
    .prepare(
      `SELECT lower(email) AS email_key FROM users
       WHERE email IS NOT NULL AND email <> ''
       GROUP BY lower(email) HAVING COUNT(*) > 1`,
    )
    .all();
  for (const { email_key: emailKey } of duplicates) {
    const rows = await db
      .prepare(
        'SELECT id FROM users WHERE lower(email) = ? ORDER BY email_verified DESC, id ASC',
      )
      .all(emailKey);
    for (const row of rows.slice(1)) {
      await db.prepare(
        'UPDATE users SET email = NULL, email_verified = 0, email_verify_token_hash = NULL, email_verify_expires_at = NULL WHERE id = ?',
      ).run(row.id);
    }
  }
  await db.exec(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique ON users(lower(email)) WHERE email IS NOT NULL AND email <> '';",
  );
}

// Recorded learning time cannot be changed after it is saved. Wrong time = delete and add again.
if (isPostgres) {
  await db.exec(`
    CREATE OR REPLACE FUNCTION activities_time_immutable_fn() RETURNS trigger AS $fn$
    BEGIN
      RAISE EXCEPTION 'Recorded time cannot be changed.';
    END;
    $fn$ LANGUAGE plpgsql;
    DROP TRIGGER IF EXISTS activities_time_immutable ON activities;
    CREATE TRIGGER activities_time_immutable
    BEFORE UPDATE OF seconds, day, source, user_id, created_at ON activities
    FOR EACH ROW EXECUTE FUNCTION activities_time_immutable_fn();
  `);
} else {
  await db.exec(`
    CREATE TRIGGER IF NOT EXISTS activities_time_immutable
    BEFORE UPDATE OF seconds, day, source, user_id, created_at ON activities
    BEGIN
      SELECT RAISE(ABORT, 'Recorded time cannot be changed.');
    END;
  `);
}

// Older builds stored tracker tokens as plain text. Move them to SHA-256 hashes.
const legacyTrackerTokens = await db
  .prepare('SELECT id, tracker_token FROM users WHERE tracker_token IS NOT NULL')
  .all();
for (const row of legacyTrackerTokens) {
  if (row.tracker_token) {
    await db.prepare('UPDATE users SET tracker_token_hash = ? WHERE id = ?').run(
      sha256Hex(row.tracker_token),
      row.id,
    );
  }
  await db.prepare('UPDATE users SET tracker_token = NULL WHERE id = ?').run(row.id);
}

// Share links used to be stored as plain text with no expiry. Hash them at
// rest (existing links keep working) and give them a bounded lifetime.
export const SHARE_TOKEN_TTL_MS = 180 * 24 * 60 * 60 * 1000;
{
  const legacyShareTokens = await db
    .prepare('SELECT id, share_token FROM users WHERE share_token IS NOT NULL')
    .all();
  for (const row of legacyShareTokens) {
    if (row.share_token) {
      await db.prepare(
        'UPDATE users SET share_token_hash = ?, share_token_expires_at = COALESCE(share_token_expires_at, ?), share_token = NULL WHERE id = ?',
      ).run(sha256Hex(row.share_token), Date.now() + SHARE_TOKEN_TTL_MS, row.id);
    }
  }
}

/**
 * Basic retention: expired sessions and one-time tokens do not pile up
 * forever. Runs at startup; the server also calls it daily.
 */
export async function cleanupExpired(nowMs = Date.now()) {
  return await transaction(async () => {
    const sessions = await db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowMs);
    const verify = await db
      .prepare(
        'UPDATE users SET email_verify_token_hash = NULL, email_verify_expires_at = NULL WHERE email_verify_expires_at IS NOT NULL AND email_verify_expires_at <= ?',
      )
      .run(nowMs);
    const reset = await db
      .prepare(
        'UPDATE users SET password_reset_token_hash = NULL, password_reset_expires_at = NULL WHERE password_reset_expires_at IS NOT NULL AND password_reset_expires_at <= ?',
      )
      .run(nowMs);
    const share = await db
      .prepare(
        'UPDATE users SET share_token_hash = NULL, share_token_expires_at = NULL WHERE share_token_expires_at IS NOT NULL AND share_token_expires_at <= ?',
      )
      .run(nowMs);
    const invites = await db
      .prepare('DELETE FROM room_invites WHERE expires_at IS NOT NULL AND expires_at <= ?')
      .run(nowMs);
    await db.prepare('DELETE FROM account_confirmations WHERE expires_at <= ?').run(nowMs);
    return {
      sessions: Number(sessions.changes),
      verifyTokens: Number(verify.changes),
      resetTokens: Number(reset.changes),
      shareTokens: Number(share.changes),
      invites: Number(invites.changes),
    };
  });
}
await cleanupExpired();

// Backfill public ids for legacy sessions so device lists can address them.
const legacySessions = await db
  .prepare('SELECT token_hash FROM sessions WHERE public_id IS NULL')
  .all();
for (const row of legacySessions) {
  await db.prepare('UPDATE sessions SET public_id = ? WHERE token_hash = ?').run(
    crypto.randomBytes(8).toString('hex'),
    row.token_hash,
  );
}

// A real, ready-to-use room so a new group always has somewhere to meet.
const roomCount = await db.prepare('SELECT COUNT(*) AS count FROM rooms').get();
if (Number(roomCount.count) === 0) {
  await db.prepare('INSERT INTO rooms (name, created_by, created_at) VALUES (?, NULL, ?)').run(
    'Study Hall',
    new Date().toISOString(),
  );
}

// Existing rooms: give the creator the owner role and a persistent membership.
const legacyRooms = await db
  .prepare('SELECT id, created_by, owner_id FROM rooms ORDER BY id ASC')
  .all();
for (const room of legacyRooms) {
  const ownerId = room.owner_id ?? room.created_by ?? null;
  if (ownerId != null) {
    if (room.owner_id == null) {
      await db.prepare('UPDATE rooms SET owner_id = ? WHERE id = ?').run(ownerId, room.id);
    }
    const member = await db
      .prepare('SELECT role FROM room_members WHERE room_id = ? AND user_id = ?')
      .get(room.id, ownerId);
    if (!member) {
      await db.prepare(
        "INSERT INTO room_members (room_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)",
      ).run(room.id, ownerId, new Date().toISOString());
    } else if (member.role !== 'owner') {
      await db.prepare("UPDATE room_members SET role = 'owner' WHERE room_id = ? AND user_id = ?").run(
        room.id,
        ownerId,
      );
    }
  }
}

// Migrate legacy "Everyone" group messages into the public Study Hall room so
// no message is silently deleted. DM messages keep recipient_id and stay private.
const legacyGlobalMessages = await db
  .prepare('SELECT COUNT(*) AS count FROM messages WHERE recipient_id IS NULL AND room_id IS NULL')
  .get();
if (Number(legacyGlobalMessages.count) > 0) {
  const firstRoom = await db.prepare('SELECT id FROM rooms ORDER BY id ASC LIMIT 1').get();
  if (firstRoom) {
    await db.prepare(
      'UPDATE messages SET room_id = ? WHERE recipient_id IS NULL AND room_id IS NULL',
    ).run(firstRoom.id);
  }
}

export function dayKey(date = new Date(), timeZone = null) {
  return timeZone ? dayKeyInTimeZone(date, timeZone) : localDayKey(date);
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function shiftDays(date, amount) {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  next.setDate(next.getDate() + amount);
  return next;
}

async function userTimeZone(userId) {
  const row = await db.prepare('SELECT timezone FROM users WHERE id = ?').get(userId);
  return normalizeTimeZone(row?.timezone) || DEFAULT_TIMEZONE;
}

function normalizeTimeZone(value) {
  return isValidTimeZone(value) ? value : null;
}

/* ------------------------------- users ------------------------------- */

const OAUTH_COLUMNS = {
  google: 'google_id',
  github: 'github_id',
  discord: 'discord_id',
};

const USER_SELECT =
  'SELECT id, username, display_name, password_hash, avatar, email, email_verified, google_id, github_id, discord_id, share_token_hash, share_token_expires_at, tracker_token_hash, hide_from_compare, auto_tracking, share_activity, sounds_enabled, timezone, role, suspended_until, suspended_reason, created_at, password_set_at, email_verified_at FROM users';

export async function getUserById(id) {
  return await db.prepare(`${USER_SELECT} WHERE id = ?`).get(id);
}

export async function getUserByUsername(username) {
  return await db.prepare(`${USER_SELECT} WHERE lower(username) = lower(?)`).get(username);
}

export async function getUserByEmail(email) {
  return await db.prepare(`${USER_SELECT} WHERE lower(email) = lower(?)`).get(email);
}

export async function getUserByOAuth(provider, providerId) {
  const column = OAUTH_COLUMNS[provider];
  if (!column) return null;
  return await db.prepare(`${USER_SELECT} WHERE ${column} = ?`).get(String(providerId));
}

export async function createOAuthUser({ username, displayName, email, emailVerified = false, provider, providerId, avatar, timezone }) {
  const column = OAUTH_COLUMNS[provider];
  if (!column) throw new Error(`Unsupported OAuth provider: ${provider}`);
  const tz = normalizeTimeZone(timezone) || DEFAULT_TIMEZONE;
  const info = await db
    .prepare(
      `INSERT INTO users (username, display_name, password_hash, avatar, email, email_verified, email_verified_at, ${column}, timezone, created_at)
       VALUES (?, ?, '', ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      username,
      displayName,
      avatar ?? null,
      email ?? null,
      email && emailVerified ? 1 : 0,
      email && emailVerified ? Date.now() : null,
      String(providerId),
      tz,
      new Date().toISOString(),
    );
  return await getUserById(Number(info.lastInsertRowid));
}

export async function linkOAuth(userId, provider, providerId, email, avatar) {
  const column = OAUTH_COLUMNS[provider];
  if (!column) throw new Error(`Unsupported OAuth provider: ${provider}`);
  const existing = await getUserById(userId);
  if (!existing) return null;
  const normalizedEmail = email ? String(email).toLowerCase() : null;
  const matchesClaimedEmail =
    normalizedEmail && existing.email && existing.email.toLowerCase() === normalizedEmail;

  // A password set before the email was verified (or with unknown timing
  // on a legacy account) is not proof the mailbox owner chose it: a
  // squatter may have registered the address and the owner may have been
  // tricked into clicking the verify link. When the provider now proves
  // ownership, that password and anything minted under it must not
  // survive. A password set after verification is the owner's and stays.
  const passwordPredatesVerification =
    Boolean(existing.password_hash) &&
    (!existing.email_verified ||
      existing.password_set_at == null ||
      existing.email_verified_at == null ||
      existing.password_set_at < existing.email_verified_at);

  if (matchesClaimedEmail && passwordPredatesVerification) {
    await db.prepare(
      `UPDATE users
       SET ${column} = ?, avatar = COALESCE(avatar, ?), email = ?, email_verified = 1,
           email_verified_at = COALESCE(email_verified_at, ?),
           email_verify_token_hash = NULL, email_verify_expires_at = NULL,
           password_hash = '', password_set_at = NULL, password_reset_token_hash = NULL,
           password_reset_expires_at = NULL, share_token = NULL, share_token_hash = NULL, share_token_expires_at = NULL,
           tracker_token = NULL, tracker_token_hash = NULL
       WHERE id = ?`,
    ).run(String(providerId), avatar ?? null, normalizedEmail, Date.now(), userId);
    await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
    await db.prepare('DELETE FROM account_confirmations WHERE user_id = ?').run(userId);
    return await getUserById(userId);
  }

  if (matchesClaimedEmail && !existing.email_verified) {
    await db.prepare(
      `UPDATE users
       SET ${column} = ?, avatar = COALESCE(avatar, ?), email = ?, email_verified = 1,
           email_verified_at = ?, email_verify_token_hash = NULL, email_verify_expires_at = NULL
       WHERE id = ?`,
    ).run(String(providerId), avatar ?? null, normalizedEmail, Date.now(), userId);
    return await getUserById(userId);
  }

  if (normalizedEmail && !existing.email) {
    await db.prepare(
      `UPDATE users SET ${column} = ?, avatar = COALESCE(avatar, ?), email = ?, email_verified = 1, email_verified_at = ? WHERE id = ?`,
    ).run(String(providerId), avatar ?? null, normalizedEmail, Date.now(), userId);
    return await getUserById(userId);
  }

  if (matchesClaimedEmail && existing.email_verified) {
    await db.prepare(
      `UPDATE users SET ${column} = ?, avatar = COALESCE(avatar, ?), email = ? WHERE id = ?`,
    ).run(String(providerId), avatar ?? null, normalizedEmail, userId);
    return await getUserById(userId);
  }

  await db.prepare(
    `UPDATE users SET ${column} = ?, avatar = COALESCE(avatar, ?) WHERE id = ?`,
  ).run(String(providerId), avatar ?? null, userId);
  return await getUserById(userId);
}

export async function createUser({ username, displayName, passwordHash, email = null, emailVerified = false, timezone = null }) {
  const tz = normalizeTimeZone(timezone) || DEFAULT_TIMEZONE;
  const info = await db
    .prepare(
      `INSERT INTO users (username, display_name, password_hash, password_set_at, email, email_verified, email_verified_at, timezone, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      username,
      displayName,
      passwordHash,
      passwordHash ? Date.now() : null,
      email ?? null,
      email && emailVerified ? 1 : 0,
      email && emailVerified ? Date.now() : null,
      tz,
      new Date().toISOString(),
    );
  return await getUserById(Number(info.lastInsertRowid));
}

export async function updateUserProfile(userId, { username, displayName, avatar, timezone }) {
  const current = await getUserById(userId);
  const tz = timezone !== undefined ? normalizeTimeZone(timezone) || current.timezone : current.timezone;
  await db.prepare(
    'UPDATE users SET username = ?, display_name = ?, avatar = ?, timezone = ? WHERE id = ?',
  ).run(username, displayName, avatar, tz, userId);
  return await getUserById(userId);
}

export async function setUserPrivacy(userId, { hideFromCompare }) {
  await db.prepare('UPDATE users SET hide_from_compare = ? WHERE id = ?').run(
    hideFromCompare ? 1 : 0,
    userId,
  );
  return await getUserById(userId);
}

/**
 * Consent prefs, updated one at a time from the permission prompts and the
 * profile settings. Only boolean fields present in the input are changed.
 */
export async function setUserConsent(userId, { autoTracking, shareActivity, soundsEnabled }) {
  const fields = [];
  const values = [];
  if (typeof autoTracking === 'boolean') {
    fields.push('auto_tracking = ?');
    values.push(autoTracking ? 1 : 0);
  }
  if (typeof shareActivity === 'boolean') {
    fields.push('share_activity = ?');
    values.push(shareActivity ? 1 : 0);
  }
  if (typeof soundsEnabled === 'boolean') {
    fields.push('sounds_enabled = ?');
    values.push(soundsEnabled ? 1 : 0);
  }
  if (fields.length > 0) {
    await db.prepare(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`).run(...values, userId);
  }
  return await getUserById(userId);
}

export async function setUserTimezone(userId, timezone) {
  const tz = normalizeTimeZone(timezone);
  if (!tz) return null;
  await db.prepare('UPDATE users SET timezone = ? WHERE id = ?').run(tz, userId);
  return await getUserById(userId);
}

export async function setUserRole(userId, role) {
  const safeRole = role === 'admin' ? 'admin' : 'user';
  await db.prepare('UPDATE users SET role = ? WHERE id = ?').run(safeRole, userId);
  return await getUserById(userId);
}

export async function setUserRoleByUsername(username, role) {
  const user = await getUserByUsername(username);
  if (!user) return null;
  return await setUserRole(user.id, role);
}

export async function suspendUser(userId, untilIso, reason = '') {
  // Suspension must also kill the long-lived credentials: a tracker token
  // would otherwise keep writing entries and the public share link would
  // keep serving while the account itself is blocked.
  await db.prepare(
    'UPDATE users SET suspended_until = ?, suspended_reason = ?, share_token = NULL, share_token_hash = NULL, share_token_expires_at = NULL, tracker_token = NULL, tracker_token_hash = NULL WHERE id = ?',
  ).run(
    untilIso,
    reason || null,
    userId,
  );
  return await getUserById(userId);
}

export async function unsuspendUser(userId) {
  await db.prepare('UPDATE users SET suspended_until = NULL, suspended_reason = NULL WHERE id = ?').run(userId);
  return await getUserById(userId);
}

export function isSuspended(user, now = Date.now()) {
  if (!user?.suspended_until) return false;
  const until = new Date(user.suspended_until).getTime();
  return Number.isFinite(until) && until > now;
}

export async function setEmailWithVerificationToken(userId, email, tokenHash, expiresAt) {
  await db.prepare(
    'UPDATE users SET email = ?, email_verified = 0, email_verified_at = NULL, email_verify_token_hash = ?, email_verify_expires_at = ? WHERE id = ?',
  ).run(email.toLowerCase(), tokenHash, expiresAt, userId);
  return await getUserById(userId);
}

export async function verifyEmailToken(tokenHash, nowMs = Date.now()) {
  const row = await db
    .prepare(
      'SELECT id FROM users WHERE email_verify_token_hash = ? AND email_verify_expires_at > ?',
    )
    .get(tokenHash, nowMs);
  if (!row) return null;
  await db.prepare(
    'UPDATE users SET email_verified = 1, email_verified_at = ?, email_verify_token_hash = NULL, email_verify_expires_at = NULL WHERE id = ?',
  ).run(nowMs, row.id);
  return await getUserById(row.id);
}

export async function setPasswordResetToken(userId, tokenHash, expiresAt) {
  await db.prepare(
    'UPDATE users SET password_reset_token_hash = ?, password_reset_expires_at = ? WHERE id = ?',
  ).run(tokenHash, expiresAt, userId);
}

export async function findPasswordResetUser(tokenHash, nowMs = Date.now()) {
  return (
    await db
      .prepare(
        'SELECT id FROM users WHERE password_reset_token_hash = ? AND password_reset_expires_at > ?',
      )
      .get(tokenHash, nowMs) ?? null
  );
}

export async function consumePasswordReset(tokenHash, passwordHash, nowMs = Date.now()) {
  const row = await findPasswordResetUser(tokenHash, nowMs);
  if (!row) return null;
  // A reset is the recovery path after a possible takeover, so credentials
  // minted before it (tracker token, public share link) must not survive it.
  await db.prepare(
    'UPDATE users SET password_hash = ?, password_set_at = ?, password_reset_token_hash = NULL, password_reset_expires_at = NULL, share_token = NULL, share_token_hash = NULL, share_token_expires_at = NULL, tracker_token = NULL, tracker_token_hash = NULL WHERE id = ?',
  ).run(passwordHash, nowMs, row.id);
  return Number(row.id);
}

export async function updatePasswordHash(userId, passwordHash) {
  await db.prepare(
    'UPDATE users SET password_hash = ?, password_set_at = ?, password_reset_token_hash = NULL, password_reset_expires_at = NULL WHERE id = ?',
  ).run(passwordHash, passwordHash ? Date.now() : null, userId);
}

/**
 * One-time emailed confirmation codes for actions a session alone must
 * never authorise on a password-less (OAuth-only) account: setting the
 * first password and deleting the account. Only the hash is stored, the
 * code is bound to one user and one purpose, and using it consumes it.
 */
export async function createAccountConfirmation(userId, purpose, tokenHash, expiresAt) {
  await db.prepare('DELETE FROM account_confirmations WHERE user_id = ? AND purpose = ?').run(userId, purpose);
  await db.prepare(
    'INSERT INTO account_confirmations (token_hash, user_id, purpose, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run(tokenHash, userId, purpose, expiresAt, Date.now());
}

export async function consumeAccountConfirmation(userId, purpose, tokenHash, nowMs = Date.now()) {
  const row = await db
    .prepare(
      'SELECT token_hash FROM account_confirmations WHERE token_hash = ? AND user_id = ? AND purpose = ? AND expires_at > ?',
    )
    .get(tokenHash, userId, purpose, nowMs);
  if (!row) return false;
  await db.prepare('DELETE FROM account_confirmations WHERE token_hash = ?').run(tokenHash);
  return true;
}

export async function getDirectoryUsers() {
  return (await db
    .prepare('SELECT id, username, display_name, avatar FROM users ORDER BY lower(display_name) ASC, id ASC')
    .all())
    .map((row) => ({
      userId: Number(row.id),
      username: row.username,
      displayName: row.display_name,
      avatar: row.avatar ?? null,
    }));
}

/** Users the viewer may see: themselves, shared-room members, accepted friends, and two-way DM contacts. Blocked pairs are hidden. */
export async function getDirectoryUsersFor(viewerId) {
  const rows = await db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.avatar
       FROM users u
       WHERE u.id = ?
          OR EXISTS (
            SELECT 1 FROM room_members m1
            JOIN room_members m2 ON m1.room_id = m2.room_id
            WHERE m1.user_id = ? AND m2.user_id = u.id AND m1.banned = 0 AND m2.banned = 0
          )
          OR EXISTS (
            SELECT 1 FROM friendships f
            WHERE f.status = 'accepted'
              AND ((f.user_id = ? AND f.friend_id = u.id) OR (f.user_id = u.id AND f.friend_id = ?))
          )
          OR (
            EXISTS (SELECT 1 FROM messages m1 WHERE m1.sender_id = ? AND m1.recipient_id = u.id)
            AND EXISTS (SELECT 1 FROM messages m2 WHERE m2.sender_id = u.id AND m2.recipient_id = ?)
          )
       ORDER BY lower(u.display_name) ASC, u.id ASC`,
    )
    .all(viewerId, viewerId, viewerId, viewerId, viewerId, viewerId);
  const blocked = new Set(
    (await db
      .prepare(
        'SELECT blocked_id AS id FROM user_blocks WHERE blocker_id = ? UNION SELECT blocker_id AS id FROM user_blocks WHERE blocked_id = ?',
      )
      .all(viewerId, viewerId))
      .map((row) => Number(row.id)),
  );
  return rows
    .filter((row) => Number(row.id) === Number(viewerId) || !blocked.has(Number(row.id)))
    .map((row) => ({
      userId: Number(row.id),
      username: row.username,
      displayName: row.display_name,
      avatar: row.avatar ?? null,
    }));
}

/* ------------------------------ sessions ----------------------------- */

export async function createSession(tokenHash, userId, expiresAt, meta = {}) {
  const now = new Date().toISOString();
  await db.prepare(
    `INSERT INTO sessions (token_hash, user_id, expires_at, created_at, public_id, user_agent, ip, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    tokenHash,
    userId,
    expiresAt,
    now,
    crypto.randomBytes(8).toString('hex'),
    meta.userAgent ? String(meta.userAgent).slice(0, 250) : null,
    meta.ip ? String(meta.ip).slice(0, 80) : null,
    now,
  );
}

export async function getUserBySession(tokenHash) {
  return await db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.password_hash, u.avatar, u.hide_from_compare, u.auto_tracking,
              u.share_activity, u.sounds_enabled, u.email, u.email_verified,
              u.timezone, u.role, u.suspended_until, u.suspended_reason, u.created_at,
              s.public_id AS session_public_id
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .get(tokenHash, Date.now());
}

export async function touchSession(tokenHash) {
  await db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').run(
    new Date().toISOString(),
    tokenHash,
  );
}

export async function deleteSession(tokenHash) {
  await db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export async function deleteExpiredSessions() {
  await db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
}

export async function listSessions(userId) {
  return (await db
    .prepare(
      `SELECT public_id AS id, user_agent, ip, created_at, last_seen_at, expires_at
       FROM sessions WHERE user_id = ? AND expires_at > ?
       ORDER BY COALESCE(last_seen_at, created_at) DESC`,
    )
    .all(userId, Date.now()))
    .map((row) => ({
      id: row.id,
      userAgent: row.user_agent ?? null,
      ip: row.ip ?? null,
      createdAt: row.created_at,
      lastSeenAt: row.last_seen_at ?? row.created_at,
      expiresAt: new Date(Number(row.expires_at)).toISOString(),
    }));
}

export async function deleteSessionByPublicId(userId, publicId) {
  const info = await db
    .prepare('DELETE FROM sessions WHERE user_id = ? AND public_id = ?')
    .run(userId, publicId);
  return Number(info.changes) > 0;
}

export async function deleteOtherSessions(userId, keepTokenHash) {
  const info = await db
    .prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?')
    .run(userId, keepTokenHash);
  return Number(info.changes);
}

export async function deleteAllUserSessions(userId) {
  const info = await db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  return Number(info.changes);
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

export async function listTasks(userId) {
  return (await db
    .prepare(`${TASK_SELECT} WHERE t.user_id = ? ORDER BY t.done ASC, t.id DESC`)
    .all(userId))
    .map(taskOut);
}

export async function getTask(userId, taskId) {
  const row = await db.prepare(`${TASK_SELECT} WHERE t.id = ? AND t.user_id = ?`).get(taskId, userId);
  return row ? taskOut(row) : null;
}

export async function createTask(userId, title) {
  const info = await db
    .prepare('INSERT INTO tasks (user_id, title, created_at) VALUES (?, ?, ?)')
    .run(userId, title, new Date().toISOString());
  return await getTask(userId, Number(info.lastInsertRowid));
}

export async function setTaskDone(userId, taskId, done, now = new Date(), timeZone = null) {
  if (done) {
    const tz = normalizeTimeZone(timeZone) || await userTimeZone(userId);
    await db.prepare(
      `UPDATE tasks
       SET done = 1, completed_at = ?, completed_day = ?
       WHERE id = ? AND user_id = ?`,
    ).run(now.toISOString(), dayKeyInTimeZone(now, tz), taskId, userId);
  } else {
    await db.prepare(
      `UPDATE tasks
       SET done = 0, completed_at = NULL, completed_day = NULL
       WHERE id = ? AND user_id = ?`,
    ).run(taskId, userId);
  }
  return await getTask(userId, taskId);
}

export async function updateTaskTitle(userId, taskId, title) {
  await db.prepare('UPDATE tasks SET title = ? WHERE id = ? AND user_id = ?').run(title, taskId, userId);
  return await getTask(userId, taskId);
}

export async function removeTask(userId, taskId) {
  const info = await db.prepare('DELETE FROM tasks WHERE id = ? AND user_id = ?').run(taskId, userId);
  return Number(info.changes) > 0;
}

/* --------------------------- focus sessions -------------------------- */

export async function focusSecondsOnDay(userId, day) {
  const row = await db
    .prepare(
      'SELECT COALESCE(SUM(duration_seconds), 0) AS seconds FROM focus_sessions WHERE user_id = ? AND day = ?',
    )
    .get(userId, day);
  return Number(row.seconds);
}

/**
 * Credit focus time as the union of intervals, never the sum of claims.
 * A session claims [endedAt - duration, endedAt]; any part already
 * credited (personal timer, stopwatch, or room round over the same
 * minutes) is subtracted, so instant repeat submissions farm nothing and
 * overlapping timers cannot double/triple-count. The credited remainder
 * is stored as one row per disjoint segment with its real start, and a
 * day can never be credited past 24 hours across focus + learning log.
 */
export async function logFocusSession(userId, taskId, durationSeconds, endedAt = new Date(), options = {}) {
  const seconds = Math.min(4 * 60 * 60, Math.max(60, Math.round(durationSeconds)));
  const tz = normalizeTimeZone(options.timeZone) || await userTimeZone(userId);
  const idemKey = options.idemKey || null;
  return await transaction(async () => {
    if (idemKey) {
      const existing = await db
        .prepare('SELECT * FROM focus_sessions WHERE user_id = ? AND idem_key = ?')
        .get(userId, idemKey);
      if (existing) {
        return {
          id: Number(existing.id),
          durationSeconds: Number(existing.duration_seconds),
          durationMinutes: Number(existing.duration_minutes),
          endedAt: existing.ended_at,
          inserted: false,
        };
      }
    }

    const endMs = endedAt.getTime();
    const startMs = endMs - seconds * 1000;
    let segments = [[startMs, endMs]];
    const overlapping = await db
      .prepare(
        `SELECT id, started_at, ended_at, duration_seconds FROM focus_sessions
         WHERE user_id = ? AND ended_at > ? AND (started_at IS NULL OR started_at < ?)
         ORDER BY ended_at ASC`,
      )
      .all(userId, new Date(startMs).toISOString(), endedAt.toISOString());
    let firstOverlapId = null;
    for (const row of overlapping) {
      const rowEnd = new Date(row.ended_at).getTime();
      const rowStart = row.started_at
        ? new Date(row.started_at).getTime()
        : rowEnd - Number(row.duration_seconds) * 1000;
      if (!(rowEnd > startMs && rowStart < endMs)) continue;
      if (firstOverlapId == null) firstOverlapId = Number(row.id);
      const next = [];
      for (const [segStart, segEnd] of segments) {
        if (rowEnd <= segStart || rowStart >= segEnd) {
          next.push([segStart, segEnd]);
          continue;
        }
        if (rowStart > segStart) next.push([segStart, rowStart]);
        if (rowEnd < segEnd) next.push([rowEnd, segEnd]);
      }
      segments = next;
      if (segments.length === 0) break;
    }

    // 24-hour day cap across every source: focus already credited today
    // plus learning-log entries (manual and tracker) on the same day.
    const day = dayKeyInTimeZone(endedAt, tz);
    const alreadyCredited = await focusSecondsOnDay(userId, day) + await activitySecondsOnDay(userId, day);
    let remainingMs = Math.max(0, 24 * 60 * 60 * 1000 - alreadyCredited * 1000);
    const creditedSegments = [];
    for (const [segStart, segEnd] of segments) {
      if (remainingMs <= 0) break;
      const takeMs = Math.min(segEnd - segStart, remainingMs);
      if (takeMs < 1000) continue;
      creditedSegments.push([segStart, segStart + takeMs]);
      remainingMs -= takeMs;
    }

    const creditedSeconds = creditedSegments.reduce(
      (sum, [segStart, segEnd]) => sum + Math.round((segEnd - segStart) / 1000),
      0,
    );
    if (creditedSeconds <= 0) {
      return {
        id: firstOverlapId,
        durationSeconds: 0,
        durationMinutes: 0,
        endedAt: endedAt.toISOString(),
        inserted: false,
        overlap: true,
      };
    }

    let firstId = null;
    for (const [index, [segStart, segEnd]] of creditedSegments.entries()) {
      const segSeconds = Math.round((segEnd - segStart) / 1000);
      const info = await db
        .prepare(
          `INSERT INTO focus_sessions (user_id, task_id, duration_minutes, duration_seconds, ended_at, day, idem_key, room_id, started_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          userId,
          taskId ?? null,
          Math.max(1, Math.round(segSeconds / 60)),
          segSeconds,
          new Date(segEnd).toISOString(),
          dayKeyInTimeZone(new Date(segEnd), tz),
          index === 0 ? idemKey : null,
          options.roomId ?? null,
          new Date(segStart).toISOString(),
        );
      if (firstId == null) firstId = Number(info.lastInsertRowid);
    }
    return {
      id: firstId,
      durationSeconds: creditedSeconds,
      durationMinutes: Math.max(1, Math.round(creditedSeconds / 60)),
      endedAt: endedAt.toISOString(),
      inserted: true,
      overlap: creditedSeconds < seconds,
    };
  });
}

export async function getStreak(userId, now = new Date(), timeZone = null) {
  const tz = normalizeTimeZone(timeZone) || await userTimeZone(userId);
  const rows = await db
    .prepare('SELECT DISTINCT day FROM focus_sessions WHERE user_id = ? ORDER BY day DESC')
    .all(userId);
  if (rows.length === 0) return 0;

  const days = new Set(rows.map((row) => row.day));
  const today = dayKeyInTimeZone(now, tz);
  const yesterday = shiftDayKey(today, -1);

  let cursor;
  if (days.has(today)) cursor = today;
  else if (days.has(yesterday)) cursor = yesterday;
  else return 0;

  let streak = 0;
  while (days.has(cursor)) {
    streak += 1;
    cursor = shiftDayKey(cursor, -1);
  }
  return streak;
}

export async function getDashboard(userId, now = new Date(), timeZone = null) {
  const tz = normalizeTimeZone(timeZone) || await userTimeZone(userId);
  const today = dayKeyInTimeZone(now, tz);
  const focus = await db
    .prepare(
      `SELECT COALESCE(SUM(duration_seconds), 0) AS seconds, COUNT(*) AS sessions
       FROM focus_sessions WHERE user_id = ? AND day = ?`,
    )
    .get(userId, today);
  const tasks = await db
    .prepare('SELECT COUNT(*) AS done FROM tasks WHERE user_id = ? AND done = 1 AND completed_day = ?')
    .get(userId, today);

  const todayFocusSeconds = Number(focus.seconds);
  return {
    today: today,
    todayFocusSeconds,
    todayFocusMinutes: Math.round(todayFocusSeconds / 60),
    todaySessions: Number(focus.sessions),
    todayTasksDone: Number(tasks.done),
    streak: await getStreak(userId, now, tz),
  };
}

/** Leaderboard ranges follow each user's own timezone. */
export async function getLeaderboard(range = 'week', now = new Date(), { limit = 100, offset = 0, viewerId = null } = {}) {
  const users = await db
    .prepare(
      'SELECT id, username, display_name, avatar, timezone, hide_from_compare FROM users ORDER BY id ASC',
    )
    .all();
  const focusRows = await db
    .prepare('SELECT user_id, day, duration_seconds FROM focus_sessions')
    .all();
  const taskRows = await db
    .prepare('SELECT user_id, completed_day FROM tasks WHERE done = 1 AND completed_day IS NOT NULL')
    .all();

  const focusByUser = new Map();
  for (const row of focusRows) {
    const id = Number(row.user_id);
    if (!focusByUser.has(id)) focusByUser.set(id, []);
    focusByUser.get(id).push(row);
  }
  const taskCounts = new Map();
  for (const row of taskRows) {
    const id = Number(row.user_id);
    if (!taskCounts.has(id)) taskCounts.set(id, []);
    taskCounts.get(id).push(row.completed_day);
  }

  const rows = await Promise.all(users.map(async (user) => {
    const userId = Number(user.id);
    const tz = normalizeTimeZone(user.timezone) || DEFAULT_TIMEZONE;
    const todayKey = dayKeyInTimeZone(now, tz);
    const fromDay =
      range === 'today' ? todayKey : range === 'week' ? weekStartKeyOfDay(todayKey) : '0000-00-00';
    let focusSeconds = 0;
    let sessions = 0;
    for (const row of focusByUser.get(userId) ?? []) {
      if (row.day >= fromDay && row.day <= todayKey) {
        focusSeconds += Number(row.duration_seconds);
        sessions += 1;
      }
    }
    let tasksDone = 0;
    for (const day of taskCounts.get(userId) ?? []) {
      if (day >= fromDay && day <= todayKey) tasksDone += 1;
    }
    return {
      userId,
      username: user.username,
      displayName: user.display_name,
      avatar: user.avatar ?? null,
      focusSeconds,
      focusMinutes: Math.round(focusSeconds / 60),
      sessions,
      tasksDone,
      streak: await getStreak(userId, now, tz),
      timezone: tz,
    };
  }));

  rows.sort(
    (a, b) =>
      b.focusSeconds - a.focusSeconds ||
      b.tasksDone - a.tasksDone ||
      b.sessions - a.sessions ||
      a.displayName.localeCompare(b.displayName),
  );

  const fromDay =
    range === 'today'
      ? dayKeyInTimeZone(now, DEFAULT_TIMEZONE)
      : range === 'week'
        ? weekStartKeyOfDay(dayKeyInTimeZone(now, DEFAULT_TIMEZONE))
        : '0000-00-00';
  // Hidden users stay off everyone else's board; the viewer still gets
  // their own row (with its would-be rank) so their standing is visible.
  const hiddenIds = new Set(
    users.filter((user) => user.hide_from_compare).map((user) => Number(user.id)),
  );
  const ranked = rows
    .filter((row) => !hiddenIds.has(row.userId))
    .map(({ timezone: _timezone, ...row }, index) => ({ ...row, rank: index + 1 }));
  const safeLimit = Math.min(200, Math.max(1, Math.floor(Number(limit)) || 100));
  const safeOffset = Math.max(0, Math.floor(Number(offset)) || 0);
  let me = null;
  if (viewerId != null) {
    const mine = rows.find((row) => row.userId === Number(viewerId));
    if (mine) {
      const { timezone: _tz, ...rest } = mine;
      const visible = ranked.find((row) => row.userId === Number(viewerId));
      me = { ...rest, rank: visible ? visible.rank : null, hidden: hiddenIds.has(Number(viewerId)) };
    }
  }
  return {
    range,
    fromDay,
    total: ranked.length,
    limit: safeLimit,
    offset: safeOffset,
    rows: ranked.slice(safeOffset, safeOffset + safeLimit),
    me,
  };
}

export async function getDailyStats(userId, days = 7, now = new Date(), timeZone = null) {
  const tz = normalizeTimeZone(timeZone) || await userTimeZone(userId);
  const count = Math.min(30, Math.max(1, Number(days) || 7));
  const today = dayKeyInTimeZone(now, tz);
  const firstDay = shiftDayKey(today, -(count - 1));

  const focusRows = await db
    .prepare(
      `SELECT day, COALESCE(SUM(duration_seconds), 0) AS seconds, COUNT(*) AS sessions
       FROM focus_sessions WHERE user_id = ? AND day >= ? GROUP BY day`,
    )
    .all(userId, firstDay);
  const taskRows = await db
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
    const day = shiftDayKey(firstDay, index);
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

function timerOut(row, now = Date.now()) {
  const status = row.timer_status || 'idle';
  const phase = row.timer_phase || 'focus';
  const durationSeconds = Number(row.timer_duration_seconds) || 1500;
  const elapsedMs =
    Number(row.timer_elapsed_ms || 0) +
    (status === 'running' && row.timer_started_at != null
      ? Math.max(0, now - Number(row.timer_started_at))
      : 0);
  const remainingMs = Math.max(0, durationSeconds * 1000 - elapsedMs);
  return {
    status,
    phase,
    round: Number(row.timer_round) || 0,
    durationSeconds,
    elapsedSeconds: Math.floor(elapsedMs / 1000),
    remainingSeconds: Math.ceil(remainingMs / 1000),
    endsAt: status === 'running' ? now + remainingMs : null,
    durations: {
      focusSeconds: Number(row.focus_seconds) || 1500,
      shortBreakSeconds: Number(row.short_break_seconds) || 300,
      longBreakSeconds: Number(row.long_break_seconds) || 900,
      longBreakEvery: Number(row.long_break_every) || 4,
    },
    runId: row.timer_run_id ?? null,
    updatedAt: row.timer_updated_at == null ? null : Number(row.timer_updated_at),
  };
}

function roomOut(row, now = Date.now()) {
  return {
    id: Number(row.id),
    name: row.name,
    visibility: row.visibility || 'public',
    createdBy: row.created_by == null ? null : Number(row.created_by),
    ownerId: row.owner_id == null ? null : Number(row.owner_id),
    createdAt: row.created_at,
    memberCount: Number(row.member_count ?? 0),
    timer: timerOut(row, now),
  };
}

const ROOM_SELECT = `
  SELECT r.*,
    (SELECT COUNT(*) FROM room_members rm WHERE rm.room_id = r.id AND rm.banned = 0) AS member_count
  FROM rooms r`;

export async function listRooms() {
  return (await db.prepare(`${ROOM_SELECT} ORDER BY r.id ASC`).all()).map((row) => roomOut(row));
}

export async function getRoom(roomId) {
  const row = await db.prepare(`${ROOM_SELECT} WHERE r.id = ?`).get(roomId);
  return row ? roomOut(row) : null;
}

export async function getRoomRaw(roomId) {
  return await db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId) ?? null;
}

export async function createRoom(name, createdBy, visibility = 'public') {
  return await transaction(async () => {
    const safeVisibility = visibility === 'private' ? 'private' : 'public';
    const now = new Date().toISOString();
    const info = await db
      .prepare(
        'INSERT INTO rooms (name, created_by, owner_id, visibility, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(name, createdBy ?? null, createdBy ?? null, safeVisibility, now);
    const roomId = Number(info.lastInsertRowid);
    if (createdBy != null) {
      await db.prepare(
        "INSERT INTO room_members (room_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?) ON CONFLICT(room_id, user_id) DO UPDATE SET role = 'owner', joined_at = excluded.joined_at",
      ).run(roomId, createdBy, now);
    }
    return await getRoom(roomId);
  });
}

/** Public rooms plus private rooms where the user is an active member. */
export async function listRoomsForUser(userId) {
  const rows = await db
    .prepare(
      `${ROOM_SELECT}
       WHERE r.visibility = 'public'
          OR EXISTS (
            SELECT 1 FROM room_members m
            WHERE m.room_id = r.id AND m.user_id = ? AND m.banned = 0
          )
       ORDER BY r.id ASC`,
    )
    .all(userId);
  return Promise.all(rows.map(async (row) => {
    const membership = await getMembership(row.id, userId);
    return {
      ...roomOut(row),
      isMember: Boolean(membership && !membership.banned),
      role: membership && !membership.banned ? membership.role : null,
      banned: Boolean(membership?.banned),
    };
  }));
}

/** Returns room metadata only when the user may see it. Private non-member -> null (404). */
export async function getRoomForUser(roomId, userId) {
  const row = await db.prepare(`${ROOM_SELECT} WHERE r.id = ?`).get(roomId);
  if (!row) return null;
  const membership = await getMembership(roomId, userId);
  const isMember = Boolean(membership && !membership.banned);
  if ((row.visibility || 'public') !== 'public' && !isMember) return null;
  return {
    ...roomOut(row),
    isMember,
    role: isMember ? membership.role : null,
  };
}

export async function updateRoom(roomId, { name, visibility }) {
  const current = await getRoom(roomId);
  if (!current) return null;
  const nextName = name ?? current.name;
  const nextVisibility = visibility ?? current.visibility;
  await db.prepare('UPDATE rooms SET name = ?, visibility = ? WHERE id = ?').run(
    nextName,
    nextVisibility === 'private' ? 'private' : 'public',
    roomId,
  );
  return await getRoom(roomId);
}

export async function deleteRoom(roomId) {
  const info = await db.prepare('DELETE FROM rooms WHERE id = ?').run(roomId);
  return Number(info.changes) > 0;
}

export async function getMembership(roomId, userId) {
  const row = await db
    .prepare('SELECT * FROM room_members WHERE room_id = ? AND user_id = ?')
    .get(roomId, userId);
  if (!row) return null;
  return {
    roomId: Number(row.room_id),
    userId: Number(row.user_id),
    role: row.role,
    joinedAt: row.joined_at,
    banned: Boolean(row.banned),
    bannedAt: row.banned_at ?? null,
    bannedBy: row.banned_by == null ? null : Number(row.banned_by),
    banReason: row.ban_reason ?? null,
  };
}

export async function listRoomMembers(roomId, { includeBanned = false } = {}) {
  const rows = await db
    .prepare(
      `SELECT m.role, m.joined_at, m.banned, m.banned_at, m.ban_reason, u.id, u.username, u.display_name, u.avatar
       FROM room_members m JOIN users u ON u.id = m.user_id
       WHERE m.room_id = ? ${includeBanned ? '' : 'AND m.banned = 0'}
       ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'moderator' THEN 1 ELSE 2 END, m.joined_at ASC, u.id ASC`,
    )
    .all(roomId);
  return rows.map((row) => ({
    userId: Number(row.id),
    username: row.username,
    displayName: row.display_name,
    avatar: row.avatar ?? null,
    role: row.role,
    joinedAt: row.joined_at,
    banned: Boolean(row.banned),
    bannedAt: row.banned_at ?? null,
    banReason: row.ban_reason ?? null,
  }));
}

export async function joinRoom(roomId, userId) {
  const membership = await getMembership(roomId, userId);
  if (membership?.banned) return { error: 'banned', membership };
  if (membership) return { membership, joined: false };
  await db.prepare(
    "INSERT INTO room_members (room_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)",
  ).run(roomId, userId, new Date().toISOString());
  return { membership: await getMembership(roomId, userId), joined: true };
}

export async function leaveRoom(roomId, userId) {
  const membership = await getMembership(roomId, userId);
  if (!membership) return { removed: false };
  if (membership.role === 'owner') return { error: 'owner' };
  await db.prepare('DELETE FROM room_members WHERE room_id = ? AND user_id = ?').run(roomId, userId);
  return { removed: true };
}

export async function setMemberRole(roomId, userId, role) {
  if (!['moderator', 'member'].includes(role)) return null;
  const membership = await getMembership(roomId, userId);
  if (!membership || membership.banned || membership.role === 'owner') return null;
  await db.prepare('UPDATE room_members SET role = ? WHERE room_id = ? AND user_id = ?').run(
    role,
    roomId,
    userId,
  );
  return await getMembership(roomId, userId);
}

export async function removeRoomMember(roomId, userId) {
  const membership = await getMembership(roomId, userId);
  if (!membership || membership.role === 'owner') return false;
  const info = await db
    .prepare('DELETE FROM room_members WHERE room_id = ? AND user_id = ?')
    .run(roomId, userId);
  return Number(info.changes) > 0;
}

export async function banRoomMember(roomId, userId, bannedBy, reason = '') {
  const now = new Date().toISOString();
  const membership = await getMembership(roomId, userId);
  if (membership) {
    if (membership.role === 'owner') return null;
    await db.prepare(
      "UPDATE room_members SET banned = 1, role = 'member', ban_only = 0, banned_at = ?, banned_by = ?, ban_reason = ? WHERE room_id = ? AND user_id = ?",
    ).run(now, bannedBy, reason || null, roomId, userId);
  } else {
    await db.prepare(
      "INSERT INTO room_members (room_id, user_id, role, joined_at, banned, ban_only, banned_at, banned_by, ban_reason) VALUES (?, ?, 'member', ?, 1, 1, ?, ?, ?)",
    ).run(roomId, userId, now, now, bannedBy, reason || null);
  }
  return await getMembership(roomId, userId);
}

export async function unbanRoomMember(roomId, userId) {
  const row = await db
    .prepare('SELECT banned, ban_only FROM room_members WHERE room_id = ? AND user_id = ?')
    .get(roomId, userId);
  if (!row || !row.banned) return null;
  if (row.ban_only) {
    // The row only recorded a ban of a non-member. Removing the ban must
    // not silently turn them into a member of (possibly private) room.
    await db.prepare('DELETE FROM room_members WHERE room_id = ? AND user_id = ?').run(roomId, userId);
    return { roomId: Number(roomId), userId: Number(userId), banned: false, removed: true };
  }
  await db.prepare(
    'UPDATE room_members SET banned = 0, banned_at = NULL, banned_by = NULL, ban_reason = NULL, role = \'member\' WHERE room_id = ? AND user_id = ?',
  ).run(roomId, userId);
  return await getMembership(roomId, userId);
}

export async function transferRoomOwnership(roomId, newOwnerId) {
  return await transaction(async () => {
    const room = await getRoom(roomId);
    if (!room || room.ownerId == null) return null;
    const target = await getMembership(roomId, newOwnerId);
    if (!target || target.banned) return null;
    const previousOwnerId = room.ownerId;
    if (Number(newOwnerId) === Number(previousOwnerId)) return room;
    await db.prepare(
      "UPDATE room_members SET role = 'owner' WHERE room_id = ? AND user_id = ?",
    ).run(roomId, newOwnerId);
    await db.prepare(
      "UPDATE room_members SET role = 'moderator' WHERE room_id = ? AND user_id = ?",
    ).run(roomId, previousOwnerId);
    await db.prepare('UPDATE rooms SET owner_id = ? WHERE id = ?').run(newOwnerId, roomId);
    return await getRoom(roomId);
  });
}

/* ------------------------------ invites ------------------------------ */

function inviteOut(row) {
  return {
    id: Number(row.id),
    roomId: Number(row.room_id),
    createdBy: row.created_by == null ? null : Number(row.created_by),
    createdAt: row.created_at,
    expiresAt: row.expires_at == null ? null : Number(row.expires_at),
    maxUses: row.max_uses == null ? null : Number(row.max_uses),
    uses: Number(row.uses ?? 0),
    revokedAt: row.revoked_at ?? null,
  };
}

export async function createRoomInvite(roomId, createdBy, { expiresAt = null, maxUses = null } = {}) {
  const token = crypto.randomBytes(24).toString('base64url');
  const info = await db
    .prepare(
      `INSERT INTO room_invites (room_id, token_hash, created_by, created_at, expires_at, max_uses)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(roomId, sha256Hex(token), createdBy, new Date().toISOString(), expiresAt, maxUses);
  const row = await db.prepare('SELECT * FROM room_invites WHERE id = ?').get(Number(info.lastInsertRowid));
  return { invite: inviteOut(row), token };
}

export async function listRoomInvites(roomId) {
  return (await db
    .prepare('SELECT * FROM room_invites WHERE room_id = ? ORDER BY id DESC')
    .all(roomId))
    .map(inviteOut);
}

export async function revokeRoomInvite(roomId, inviteId) {
  const info = await db
    .prepare('UPDATE room_invites SET revoked_at = ? WHERE id = ? AND room_id = ? AND revoked_at IS NULL')
    .run(new Date().toISOString(), inviteId, roomId);
  return Number(info.changes) > 0;
}

export async function getInviteByToken(token) {
  if (typeof token !== 'string' || token.length < 16) return null;
  const row = await db
    .prepare('SELECT * FROM room_invites WHERE token_hash = ?')
    .get(sha256Hex(token));
  if (!row) return null;
  return inviteOut(row);
}

export function isInviteUsable(invite, nowMs = Date.now()) {
  if (!invite) return false;
  if (invite.revokedAt) return false;
  if (invite.expiresAt != null && invite.expiresAt <= nowMs) return false;
  if (invite.maxUses != null && invite.uses >= invite.maxUses) return false;
  return true;
}

export async function acceptRoomInvite(token, userId) {
  const invite = await getInviteByToken(token);
  if (!isInviteUsable(invite)) return { error: 'invalid' };
  const room = await getRoom(invite.roomId);
  if (!room) return { error: 'invalid' };
  const membership = await getMembership(invite.roomId, userId);
  if (membership?.banned) return { error: 'banned' };
  if (membership) return { room: await getRoomForUser(invite.roomId, userId), joined: false };
  await db.prepare(
    "INSERT INTO room_members (room_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)",
  ).run(invite.roomId, userId, new Date().toISOString());
  await db.prepare('UPDATE room_invites SET uses = uses + 1 WHERE id = ?').run(invite.id);
  return { room: await getRoomForUser(invite.roomId, userId), joined: true };
}

/* --------------------------- shared room timer ----------------------- */

const TIMER_COLUMNS = {
  status: 'timer_status',
  phase: 'timer_phase',
  durationSeconds: 'timer_duration_seconds',
  elapsedMs: 'timer_elapsed_ms',
  startedAt: 'timer_started_at',
  runId: 'timer_run_id',
  round: 'timer_round',
  focusSeconds: 'focus_seconds',
  shortBreakSeconds: 'short_break_seconds',
  longBreakSeconds: 'long_break_seconds',
  longBreakEvery: 'long_break_every',
};

export async function getRoomTimer(roomId) {
  const row = await getRoomRaw(roomId);
  if (!row) return null;
  return {
    status: row.timer_status || 'idle',
    phase: row.timer_phase || 'focus',
    durationSeconds: Number(row.timer_duration_seconds) || 1500,
    elapsedMs: Number(row.timer_elapsed_ms) || 0,
    startedAt: row.timer_started_at == null ? null : Number(row.timer_started_at),
    runId: row.timer_run_id ?? null,
    round: Number(row.timer_round) || 0,
    focusSeconds: Number(row.focus_seconds) || 1500,
    shortBreakSeconds: Number(row.short_break_seconds) || 300,
    longBreakSeconds: Number(row.long_break_seconds) || 900,
    longBreakEvery: Number(row.long_break_every) || 4,
    updatedAt: row.timer_updated_at == null ? null : Number(row.timer_updated_at),
  };
}

export async function updateRoomTimer(roomId, fields) {
  const sets = [];
  const values = [];
  for (const [key, column] of Object.entries(TIMER_COLUMNS)) {
    if (fields[key] !== undefined) {
      sets.push(`${column} = ?`);
      values.push(fields[key]);
    }
  }
  sets.push('timer_updated_at = ?');
  values.push(Date.now());
  values.push(roomId);
  await db.prepare(`UPDATE rooms SET ${sets.join(', ')} WHERE id = ?`).run(...values);
  return await getRoomTimer(roomId);
}

export async function addTimerParticipant(runId, roomId, userId, elapsedMs = 0) {
  if (!runId) return;
  const start = Math.max(0, Math.round(elapsedMs));
  await db.prepare(
    `INSERT INTO room_timer_participants
       (run_id, room_id, user_id, joined_at, present_ms, segment_started_elapsed_ms)
     VALUES (?, ?, ?, ?, 0, ?)
     ON CONFLICT(run_id, user_id) DO UPDATE SET
       segment_started_elapsed_ms = COALESCE(segment_started_elapsed_ms, excluded.segment_started_elapsed_ms)`,
  ).run(runId, roomId, userId, new Date().toISOString(), start);
}

/** Close one participant's open presence segment at the given timer elapsed. */
export async function closeTimerParticipant(runId, userId, elapsedMs) {
  if (!runId) return;
  const row = await db
    .prepare('SELECT present_ms, segment_started_elapsed_ms FROM room_timer_participants WHERE run_id = ? AND user_id = ?')
    .get(runId, userId);
  if (!row || row.segment_started_elapsed_ms == null) return;
  const segment = Math.max(0, Math.round(elapsedMs) - Number(row.segment_started_elapsed_ms));
  await db.prepare(
    'UPDATE room_timer_participants SET present_ms = ?, segment_started_elapsed_ms = NULL WHERE run_id = ? AND user_id = ?',
  ).run(Number(row.present_ms || 0) + segment, runId, userId);
}

export async function closeAllTimerParticipants(runId, elapsedMs) {
  if (!runId) return;
  for (const participant of await listTimerParticipants(runId)) {
    await closeTimerParticipant(runId, participant.userId, elapsedMs);
  }
}

export async function listTimerParticipants(runId) {
  return (await db
    .prepare(
      'SELECT user_id, present_ms, segment_started_elapsed_ms FROM room_timer_participants WHERE run_id = ? ORDER BY user_id ASC',
    )
    .all(runId))
    .map((row) => ({
      userId: Number(row.user_id),
      presentMs: Number(row.present_ms || 0),
      segmentStartedElapsedMs:
        row.segment_started_elapsed_ms == null ? null : Number(row.segment_started_elapsed_ms),
    }));
}

export async function listRoomsWithRunningTimers() {
  return (await db
    .prepare("SELECT id FROM rooms WHERE timer_status = 'running'")
    .all())
    .map((row) => Number(row.id));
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

export async function createActivity(userId, { kind, name, topic, seconds, day, source = 'manual' }) {
  const safeKind = ACTIVITY_KINDS.includes(kind) ? kind : 'other';
  const info = await db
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
  return activityOut(await db.prepare('SELECT * FROM activities WHERE id = ?').get(Number(info.lastInsertRowid)));
}

export async function listActivities(userId, limit = 80) {
  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 80));
  return (await db
    .prepare('SELECT * FROM activities WHERE user_id = ? ORDER BY day DESC, id DESC LIMIT ?')
    .all(userId, safeLimit))
    .map(activityOut);
}

// Only metadata can change. seconds, day, source and created_at stay as recorded.
export async function updateActivity(userId, activityId, { kind, name, topic }) {
  const existing = await db
    .prepare('SELECT id FROM activities WHERE id = ? AND user_id = ?')
    .get(activityId, userId);
  if (!existing) return null;
  const safeKind = ACTIVITY_KINDS.includes(kind) ? kind : 'other';
  await db.prepare('UPDATE activities SET kind = ?, name = ?, topic = ? WHERE id = ? AND user_id = ?').run(
    safeKind,
    name,
    topic,
    activityId,
    userId,
  );
  return activityOut(await db.prepare('SELECT * FROM activities WHERE id = ?').get(activityId));
}

export async function removeActivity(userId, activityId) {
  return await transaction(async () => {
    const existing = await db
      .prepare('SELECT id FROM activities WHERE id = ? AND user_id = ?')
      .get(activityId, userId);
    if (!existing) return false;
    // The tracker event is the dedupe/overlap record for this entry; deleting
    // the entry must delete it too or the period stays blocked from re-tracking
    // and keeps showing up in exports.
    await db.prepare('DELETE FROM tracker_events WHERE user_id = ? AND activity_id = ?').run(userId, activityId);
    const info = await db.prepare('DELETE FROM activities WHERE id = ? AND user_id = ?').run(activityId, userId);
    return Number(info.changes) > 0;
  });
}

export async function activitySecondsOnDay(userId, day) {
  const row = await db
    .prepare('SELECT COALESCE(SUM(seconds), 0) AS seconds FROM activities WHERE user_id = ? AND day = ?')
    .get(userId, day);
  return Number(row.seconds);
}

export async function clearAutoActivities(userId) {
  return await transaction(async () => {
    await db.prepare('DELETE FROM tracker_events WHERE user_id = ?').run(userId);
    const info = await db
      .prepare("DELETE FROM activities WHERE user_id = ? AND source = 'tracker'")
      .run(userId);
    return Number(info.changes);
  });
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

export async function getActivitySummary(userId, range = 'week', now = new Date(), timeZone = null) {
  const tz = normalizeTimeZone(timeZone) || await userTimeZone(userId);
  const safeRange = ['week', 'month', 'all'].includes(range) ? range : 'week';
  const dayCount = safeRange === 'week' ? 7 : safeRange === 'month' ? 30 : null;
  const today = dayKeyInTimeZone(now, tz);
  const firstDay = dayCount ? shiftDayKey(today, -(dayCount - 1)) : null;
  const fromKey = firstDay ?? '0000-00-00';

  const rows = await db
    .prepare(
      'SELECT kind, name, topic, seconds, day, source FROM activities WHERE user_id = ? AND day >= ? AND day <= ? ORDER BY day DESC, id DESC',
    )
    .all(userId, fromKey, today);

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
      const day = shiftDayKey(firstDay, index);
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

export async function getShareInfo(userId) {
  const row = await db
    .prepare('SELECT share_token_hash, share_token_expires_at, tracker_token_hash FROM users WHERE id = ?')
    .get(userId);
  const shareEnabled = Boolean(
    row?.share_token_hash &&
      (row.share_token_expires_at == null || Number(row.share_token_expires_at) > Date.now()),
  );
  return {
    // The plain-text link is only ever returned once, when it is created;
    // at rest only its hash exists, so it cannot be shown again on reload.
    shareToken: null,
    shareEnabled,
    shareExpiresAt: shareEnabled ? Number(row.share_token_expires_at) : null,
    trackerTokenSet: Boolean(row?.tracker_token_hash),
  };
}

/** Create (or rotate) the public share link; returns the plain-text token once. */
export async function ensureShareToken(userId) {
  const token = crypto.randomBytes(18).toString('base64url');
  await db.prepare(
    'UPDATE users SET share_token = NULL, share_token_hash = ?, share_token_expires_at = ? WHERE id = ?',
  ).run(sha256Hex(token), Date.now() + SHARE_TOKEN_TTL_MS, userId);
  return token;
}

export async function disableShare(userId) {
  await db.prepare(
    'UPDATE users SET share_token = NULL, share_token_hash = NULL, share_token_expires_at = NULL WHERE id = ?',
  ).run(userId);
  return await getShareInfo(userId);
}

// Tracker tokens are shown once and stored only as a SHA-256 hash.
export async function createTrackerToken(userId) {
  const token = crypto.randomBytes(18).toString('base64url');
  await db.prepare('UPDATE users SET tracker_token_hash = ?, tracker_token = NULL WHERE id = ?').run(
    sha256Hex(token),
    userId,
  );
  return token;
}

/** Returns a new plain-text token only when none was set yet, else null. */
export async function ensureTrackerToken(userId) {
  if ((await getShareInfo(userId)).trackerTokenSet) return null;
  return await createTrackerToken(userId);
}

export async function rotateTrackerToken(userId) {
  return await createTrackerToken(userId);
}

export async function revokeTrackerToken(userId) {
  await db.prepare('UPDATE users SET tracker_token_hash = NULL WHERE id = ?').run(userId);
}

/** Kill both long-lived credentials (public share link + tracker token). */
export async function revokeShareAndTrackerTokens(userId) {
  await db.prepare(
    'UPDATE users SET share_token = NULL, share_token_hash = NULL, share_token_expires_at = NULL, tracker_token = NULL, tracker_token_hash = NULL WHERE id = ?',
  ).run(userId);
}

export async function getUserByTrackerToken(token) {
  if (typeof token !== 'string' || token.length < 16) return null;
  return await db.prepare(`${USER_SELECT} WHERE tracker_token_hash = ?`).get(sha256Hex(token)) ?? null;
}

/* ------------------------ tracker ingest helpers --------------------- */
export async function trackerIdExists(userId, idKey) {
  if (!idKey) return false;
  return Boolean(
    await db.prepare('SELECT 1 AS found FROM tracker_events WHERE user_id = ? AND id_key = ?').get(userId, idKey),
  );
}

async function overlappingTrackerEvents(userId, startMs, endMs) {
  return await db
    .prepare('SELECT * FROM tracker_events WHERE user_id = ? AND ended_at > ? AND started_at < ?')
    .all(userId, startMs, endMs);
}

/** Seconds of already-tracked time inside the given window. */
export async function trackerOverlapSeconds(userId, startMs, endMs) {
  let overlapMs = 0;
  for (const row of await overlappingTrackerEvents(userId, startMs, endMs)) {
    overlapMs += Math.max(0, Math.min(endMs, Number(row.ended_at)) - Math.max(startMs, Number(row.started_at)));
  }
  return Math.round(overlapMs / 1000);
}

/**
 * Browser-extension time wins over PC-tracker browser time.
 * Removes the overlapping portion from PC tracker entries.
 */
export async function trimPcTrackerOverlap(userId, startMs, endMs) {
  const rows = await db
    .prepare(
      "SELECT * FROM tracker_events WHERE user_id = ? AND source = 'pc' AND ended_at > ? AND started_at < ?",
    )
    .all(userId, startMs, endMs);
  let removedSeconds = 0;
  for (const row of rows) {
    const rowStart = Number(row.started_at);
    const rowEnd = Number(row.ended_at);
    const overlapMs = Math.max(0, Math.min(endMs, rowEnd) - Math.max(startMs, rowStart));
    const overlapSec = Math.round(overlapMs / 1000);
    if (overlapSec <= 0) continue;
    removedSeconds += overlapSec;

    // The surviving time is up to two segments: before and after the trimmed
    // window. Keep both, each with a window that matches its seconds, so
    // later overlap maths and re-tracking see the real surviving periods.
    const segments = [
      { start: rowStart, end: Math.min(rowEnd, startMs) },
      { start: Math.max(rowStart, endMs), end: rowEnd },
    ]
      .map((segment) => ({ ...segment, seconds: Math.round((segment.end - segment.start) / 1000) }))
      .filter((segment) => segment.seconds >= 5);

    const activity =
      row.activity_id != null
        ? await db.prepare('SELECT * FROM activities WHERE id = ? AND user_id = ?').get(row.activity_id, userId)
        : null;
    if (activity) {
      // Re-insert with the smaller time; the immutable trigger blocks direct edits.
      await db.prepare('DELETE FROM activities WHERE id = ? AND user_id = ?').run(activity.id, userId);
    }
    await db.prepare('DELETE FROM tracker_events WHERE id = ?').run(row.id);

    for (const segment of segments) {
      let activityId = null;
      if (activity) {
        activityId = (await createActivity(userId, {
          kind: activity.kind,
          name: activity.name,
          topic: activity.topic,
          seconds: segment.seconds,
          day: activity.day,
          source: 'tracker',
        })).id;
      }
      await recordTrackerEvent({
        userId,
        activityId,
        source: 'pc',
        name: row.name,
        startedAt: segment.start,
        endedAt: segment.end,
        seconds: segment.seconds,
        idKey: null,
      });
    }
  }
  return removedSeconds;
}

export async function recordTrackerEvent({ userId, activityId, source, name, startedAt, endedAt, seconds, idKey }) {
  await db.prepare(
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

/** Avatar for an active public share link, served by the share route. */
export async function getPublicShareAvatar(token, now = new Date()) {
  if (typeof token !== 'string' || token.length < 8) return null;
  const user = await db
    .prepare(
      `SELECT avatar FROM users
       WHERE share_token_hash = ?
         AND (share_token_expires_at IS NULL OR share_token_expires_at > ?)
         AND (suspended_until IS NULL OR suspended_until <= ?)`,
    )
    .get(sha256Hex(token), now.getTime(), now.toISOString());
  return user?.avatar ?? null;
}

export async function getPublicShare(token, now = new Date()) {
  if (typeof token !== 'string' || token.length < 8) return null;
  const user = await db
    .prepare(
      `SELECT id, username, display_name, avatar, timezone, created_at FROM users
       WHERE share_token_hash = ?
         AND (share_token_expires_at IS NULL OR share_token_expires_at > ?)
         AND (suspended_until IS NULL OR suspended_until <= ?)`,
    )
    .get(sha256Hex(token), now.getTime(), now.toISOString());
  if (!user) return null;
  const userId = Number(user.id);
  const tz = normalizeTimeZone(user.timezone) || DEFAULT_TIMEZONE;

  const focusTotal = await db
    .prepare('SELECT COALESCE(SUM(duration_seconds), 0) AS seconds, COUNT(*) AS sessions FROM focus_sessions WHERE user_id = ?')
    .get(userId);
  const tasksDone = await db
    .prepare('SELECT COUNT(*) AS done FROM tasks WHERE user_id = ? AND done = 1')
    .get(userId);
  const today = dayKeyInTimeZone(now, tz);
  const weekStart = shiftDayKey(today, -6);
  const weekRows = await db
    .prepare(
      `SELECT day, COALESCE(SUM(duration_seconds), 0) AS seconds
       FROM focus_sessions WHERE user_id = ? AND day >= ? AND day <= ? GROUP BY day`,
    )
    .all(userId, weekStart, today);
  const weekMap = new Map(weekRows.map((row) => [row.day, Number(row.seconds)]));
  let weekSeconds = 0;
  const weekByDay = [];
  for (let index = 0; index < 7; index += 1) {
    const day = shiftDayKey(weekStart, index);
    const seconds = weekMap.get(day) ?? 0;
    weekSeconds += seconds;
    weekByDay.push({ day, seconds });
  }

  const learning = await getActivitySummary(userId, 'all', now, tz);
  const recent = (await db
    .prepare('SELECT * FROM activities WHERE user_id = ? ORDER BY day DESC, id DESC LIMIT 12')
    .all(userId))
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
      streak: await getStreak(userId, now, tz),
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

export const REMOVED_MESSAGE_BODY = '[Message removed by a moderator]';

function messageOut(row) {
  return {
    id: Number(row.id),
    senderId: Number(row.sender_id),
    senderName: row.display_name,
    senderAvatar: row.avatar ?? null,
    recipientId: row.recipient_id == null ? null : Number(row.recipient_id),
    roomId: row.room_id == null ? null : Number(row.room_id),
    body: row.deleted_at ? REMOVED_MESSAGE_BODY : row.body,
    createdAt: row.created_at,
    deletedAt: row.deleted_at ?? null,
  };
}

export async function createMessage(senderId, recipientIdOrOptions, bodyArg) {
  let recipientId;
  let roomId = null;
  let body = bodyArg;
  if (recipientIdOrOptions && typeof recipientIdOrOptions === 'object') {
    recipientId = recipientIdOrOptions.recipientId ?? null;
    roomId = recipientIdOrOptions.roomId ?? null;
    body = recipientIdOrOptions.body;
  } else {
    recipientId = recipientIdOrOptions ?? null;
  }
  const info = await db
    .prepare('INSERT INTO messages (sender_id, recipient_id, room_id, body, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(senderId, recipientId, roomId, body, new Date().toISOString());
  return await getMessage(Number(info.lastInsertRowid));
}

export async function getMessage(messageId) {
  const row = await db
    .prepare(
      `SELECT m.*, u.display_name, u.avatar
       FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?`,
    )
    .get(messageId);
  return row ? messageOut(row) : null;
}

function pageMessages(rows, limit) {
  // Rows come back newest-first with one extra row to detect older history.
  const hasMore = rows.length > limit;
  const page = (hasMore ? rows.slice(0, limit) : rows).slice().reverse().map(messageOut);
  return { messages: page, hasMore, nextBeforeId: page.length ? page[0].id : null };
}

export async function listRoomMessages(roomId, limit = 100, beforeId = null) {
  const safeLimit = Math.min(200, Math.max(1, Math.floor(Number(limit)) || 100));
  const cursor = Number.isInteger(Number(beforeId)) && Number(beforeId) > 0 ? Number(beforeId) : null;
  const rows = await db
    .prepare(
      `SELECT m.*, u.display_name, u.avatar
       FROM messages m JOIN users u ON u.id = m.sender_id
       WHERE m.room_id = ? ${cursor ? 'AND m.id < ?' : ''}
       ORDER BY m.id DESC LIMIT ?`,
    )
    .all(...(cursor ? [roomId, cursor, safeLimit + 1] : [roomId, safeLimit + 1]));
  return pageMessages(rows, safeLimit);
}

export async function listDmMessages(userId, recipientId, limit = 100, beforeId = null) {
  const safeLimit = Math.min(200, Math.max(1, Math.floor(Number(limit)) || 100));
  const cursor = Number.isInteger(Number(beforeId)) && Number(beforeId) > 0 ? Number(beforeId) : null;
  const rows = await db
    .prepare(
      `SELECT m.*, u.display_name, u.avatar
       FROM messages m JOIN users u ON u.id = m.sender_id
       WHERE ((m.sender_id = ? AND m.recipient_id = ?)
          OR (m.sender_id = ? AND m.recipient_id = ?))
         ${cursor ? 'AND m.id < ?' : ''}
       ORDER BY m.id DESC LIMIT ?`,
    )
    .all(
      ...(cursor
        ? [userId, recipientId, recipientId, userId, cursor, safeLimit + 1]
        : [userId, recipientId, recipientId, userId, safeLimit + 1]),
    );
  return pageMessages(rows, safeLimit);
}

/** Backwards-compatible alias: DM history only (group chat moved to rooms). */
export async function listMessages(userId, recipientId = null, limit = 100) {
  if (recipientId == null) return [];
  return (await listDmMessages(userId, recipientId, limit)).messages;
}

export async function softDeleteMessage(messageId, moderatorId) {
  await db.prepare(
    "UPDATE messages SET deleted_at = ?, deleted_by = ?, body = ? WHERE id = ? AND deleted_at IS NULL",
  ).run(new Date().toISOString(), moderatorId, REMOVED_MESSAGE_BODY, messageId);
  return await getMessage(messageId);
}

export async function listMessagesAuthoredBy(userId, limit = 1000, offset = 0) {
  return (await db
    .prepare(
      `SELECT m.*, u.display_name, u.avatar FROM messages m JOIN users u ON u.id = m.sender_id
       WHERE m.sender_id = ? ORDER BY m.id DESC LIMIT ? OFFSET ?`,
    )
    .all(userId, limit, offset))
    .map(messageOut);
}

export async function listDmMessagesForUser(userId, limit = 2000, offset = 0) {
  return (await db
    .prepare(
      `SELECT m.*, u.display_name, u.avatar FROM messages m JOIN users u ON u.id = m.sender_id
       WHERE m.recipient_id = ? ORDER BY m.id DESC LIMIT ? OFFSET ?`,
    )
    .all(userId, limit, offset))
    .map(messageOut);
}

/* ------------------------- blocks and reports ------------------------ */

export async function isBlockedBetween(a, b) {
  if (a == null || b == null) return false;
  const row = await db
    .prepare(
      `SELECT 1 AS found FROM user_blocks
       WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)`,
    )
    .get(a, b, b, a);
  return Boolean(row);
}

export async function blockUser(blockerId, targetId) {
  await db.prepare(
    'INSERT INTO user_blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
  ).run(blockerId, targetId, new Date().toISOString());
  await db.prepare(
    'DELETE FROM friendships WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)',
  ).run(blockerId, targetId, targetId, blockerId);
}

/* ------------------------------ friends ------------------------------ */

function friendOut(row) {
  return {
    userId: Number(row.id),
    username: row.username,
    displayName: row.display_name,
    avatar: row.avatar ?? null,
    since: row.updated_at || row.created_at,
  };
}

export async function listFriends(userId) {
  const acceptedRows = await db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.avatar, f.created_at, f.updated_at
       FROM friendships f
       JOIN users u ON u.id = CASE WHEN f.user_id = ? THEN f.friend_id ELSE f.user_id END
       WHERE (f.user_id = ? OR f.friend_id = ?) AND f.status = 'accepted'
       ORDER BY lower(u.display_name) ASC`,
    )
    .all(userId, userId, userId);

  const incomingRows = await db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.avatar, f.created_at, f.updated_at
       FROM friendships f
       JOIN users u ON u.id = f.user_id
       WHERE f.friend_id = ? AND f.status = 'pending'
       ORDER BY f.created_at DESC`,
    )
    .all(userId);

  const outgoingRows = await db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.avatar, f.created_at, f.updated_at
       FROM friendships f
       JOIN users u ON u.id = f.friend_id
       WHERE f.user_id = ? AND f.status = 'pending'
       ORDER BY f.created_at DESC`,
    )
    .all(userId);

  return {
    friends: acceptedRows.map(friendOut),
    incoming: incomingRows.map(friendOut),
    outgoing: outgoingRows.map(friendOut),
  };
}

export async function sendFriendRequest(fromUserId, rawUsername) {
  const clean = String(rawUsername || '').trim().replace(/^@+/, '');
  if (!clean) return { error: 'Enter a username to add a friend.', status: 400 };

  const target = await getUserByUsername(clean);
  if (!target) return { error: `No user found with @${clean}.`, status: 404 };
  if (Number(target.id) === Number(fromUserId)) {
    return { error: 'You cannot add yourself as a friend.', status: 400 };
  }
  if (await isBlockedBetween(fromUserId, target.id)) {
    return { error: 'Cannot send a friend request because one of you has blocked the other.', status: 403 };
  }

  const existing = await db
    .prepare(
      `SELECT id, user_id, friend_id, status FROM friendships
       WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)`,
    )
    .get(fromUserId, target.id, target.id, fromUserId);

  const now = new Date().toISOString();
  if (existing) {
    if (existing.status === 'accepted') {
      return { error: `You are already friends with @${target.username}.`, status: 409 };
    }
    if (Number(existing.user_id) === Number(fromUserId)) {
      return { error: `Friend request already sent to @${target.username}.`, status: 409 };
    }
    // Target already sent us a request — accept it immediately.
    await db.prepare("UPDATE friendships SET status = 'accepted', updated_at = ? WHERE id = ?").run(now, existing.id);
    return { ok: true, accepted: true, targetId: Number(target.id), targetUsername: target.username };
  }

  await db.prepare(
    "INSERT INTO friendships (user_id, friend_id, status, created_at, updated_at) VALUES (?, ?, 'pending', ?, ?)",
  ).run(fromUserId, target.id, now, now);

  return { ok: true, accepted: false, targetId: Number(target.id), targetUsername: target.username };
}

export async function respondFriendRequest(userId, requesterId, accept) {
  const row = await db
    .prepare(
      "SELECT id FROM friendships WHERE user_id = ? AND friend_id = ? AND status = 'pending'",
    )
    .get(requesterId, userId);
  if (!row) return false;

  if (accept) {
    await db.prepare("UPDATE friendships SET status = 'accepted', updated_at = ? WHERE id = ?").run(
      new Date().toISOString(),
      row.id,
    );
  } else {
    await db.prepare('DELETE FROM friendships WHERE id = ?').run(row.id);
  }
  return true;
}

export async function removeFriend(userId, otherUserId) {
  const info = await db
    .prepare(
      'DELETE FROM friendships WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)',
    )
    .run(userId, otherUserId, otherUserId, userId);
  return Number(info.changes) > 0;
}

export async function unblockUser(blockerId, targetId) {
  const info = await db
    .prepare('DELETE FROM user_blocks WHERE blocker_id = ? AND blocked_id = ?')
    .run(blockerId, targetId);
  return Number(info.changes) > 0;
}

export async function listBlockedUsers(userId) {
  return (await db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.avatar, b.created_at
       FROM user_blocks b JOIN users u ON u.id = b.blocked_id
       WHERE b.blocker_id = ? ORDER BY b.created_at DESC`,
    )
    .all(userId))
    .map((row) => ({
      userId: Number(row.id),
      username: row.username,
      displayName: row.display_name,
      avatar: row.avatar ?? null,
      blockedAt: row.created_at,
    }));
}

export async function createReport({ reporterId, targetType, targetId, reason, details }) {
  const info = await db
    .prepare(
      `INSERT INTO reports (reporter_id, target_type, target_id, reason, details, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'open', ?)`,
    )
    .run(reporterId, targetType, String(targetId), reason, details || null, new Date().toISOString());
  return await getReport(Number(info.lastInsertRowid));
}

function reportOut(row) {
  return {
    id: Number(row.id),
    reporterId: row.reporter_id == null ? null : Number(row.reporter_id),
    reporterName: row.reporter_name ?? null,
    targetType: row.target_type,
    targetId: row.target_id,
    reason: row.reason,
    details: row.details ?? null,
    status: row.status,
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at ?? null,
    reviewedBy: row.reviewed_by == null ? null : Number(row.reviewed_by),
    resolution: row.resolution ?? null,
  };
}

export async function getReport(reportId) {
  const row = await db
    .prepare(
      `SELECT r.*, u.display_name AS reporter_name FROM reports r
       LEFT JOIN users u ON u.id = r.reporter_id WHERE r.id = ?`,
    )
    .get(reportId);
  return row ? reportOut(row) : null;
}

export async function listReports({ status = null } = {}) {
  const rows = status
    ? await db
        .prepare(
          `SELECT r.*, u.display_name AS reporter_name FROM reports r
           LEFT JOIN users u ON u.id = r.reporter_id WHERE r.status = ? ORDER BY r.id DESC LIMIT 200`,
        )
        .all(status)
    : await db
        .prepare(
          `SELECT r.*, u.display_name AS reporter_name FROM reports r
           LEFT JOIN users u ON u.id = r.reporter_id ORDER BY r.id DESC LIMIT 200`,
        )
        .all();
  return rows.map(reportOut);
}

export async function updateReport(reportId, { status, reviewedBy, resolution }) {
  await db.prepare(
    'UPDATE reports SET status = ?, reviewed_by = ?, reviewed_at = ?, resolution = ? WHERE id = ?',
  ).run(status, reviewedBy ?? null, new Date().toISOString(), resolution ?? null, reportId);
  return await getReport(reportId);
}

export async function addModerationLog({ adminId, action, targetType, targetId, notes }) {
  await db.prepare(
    'INSERT INTO moderation_log (admin_id, action, target_type, target_id, notes, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(adminId ?? null, action, targetType, targetId == null ? null : String(targetId), notes ?? null, new Date().toISOString());
}

/* --------------------- account export and deletion ------------------- */

export async function exportUserData(userId) {
  const user = await getUserById(userId);
  if (!user) return null;
  const tasks = await listTasks(userId);
  const focusSessions = (await db
    .prepare(
      `SELECT id, task_id, duration_minutes, duration_seconds, ended_at, day, room_id
       FROM focus_sessions WHERE user_id = ? ORDER BY id ASC`,
    )
    .all(userId))
    .map((row) => ({
      id: Number(row.id),
      taskId: row.task_id == null ? null : Number(row.task_id),
      durationMinutes: Number(row.duration_minutes),
      durationSeconds: Number(row.duration_seconds),
      endedAt: row.ended_at,
      day: row.day,
      roomId: row.room_id == null ? null : Number(row.room_id),
    }));
  const trackerEvents = (await db
    .prepare(
      'SELECT id, source, name, started_at, ended_at, seconds, created_at FROM tracker_events WHERE user_id = ? ORDER BY id ASC',
    )
    .all(userId))
    .map((row) => ({
      id: Number(row.id),
      source: row.source,
      name: row.name,
      startedAt: new Date(Number(row.started_at)).toISOString(),
      endedAt: new Date(Number(row.ended_at)).toISOString(),
      seconds: Number(row.seconds),
      createdAt: row.created_at,
    }));
  const memberships = (await db
    .prepare(
      `SELECT m.room_id, r.name, r.visibility, m.role, m.joined_at, m.banned
       FROM room_members m JOIN rooms r ON r.id = m.room_id WHERE m.user_id = ? ORDER BY m.room_id ASC`,
    )
    .all(userId))
    .map((row) => ({
      roomId: Number(row.room_id),
      roomName: row.name,
      visibility: row.visibility,
      role: row.role,
      joinedAt: row.joined_at,
      banned: Boolean(row.banned),
    }));
  const roomsOwned = (await db
    .prepare('SELECT id, name, visibility, created_at FROM rooms WHERE owner_id = ? ORDER BY id ASC')
    .all(userId))
    .map((row) => ({
      id: Number(row.id),
      name: row.name,
      visibility: row.visibility,
      createdAt: row.created_at,
    }));
  const reportsFiled = (await db
    .prepare('SELECT id, target_type, target_id, reason, details, status, created_at FROM reports WHERE reporter_id = ? ORDER BY id ASC')
    .all(userId))
    .map((row) => ({
      id: Number(row.id),
      targetType: row.target_type,
      targetId: row.target_id,
      reason: row.reason,
      details: row.details ?? null,
      status: row.status,
      createdAt: row.created_at,
    }));

  // Export must never silently truncate: learning entries and messages are
  // read in full (paged internally), and the counts below let the user
  // verify completeness. truncated stays false unless a future cap returns.
  const learningEntries = [];
  for (let offset = 0; ; offset += 500) {
    const page = (await db
      .prepare('SELECT * FROM activities WHERE user_id = ? ORDER BY day DESC, id DESC LIMIT 500 OFFSET ?')
      .all(userId, offset))
      .map(activityOut);
    learningEntries.push(...page);
    if (page.length < 500) break;
  }
  const authored = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await listMessagesAuthoredBy(userId, 1000, offset);
    authored.push(...page);
    if (page.length < 1000) break;
  }
  const received = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await listDmMessagesForUser(userId, 1000, offset);
    received.push(...page);
    if (page.length < 1000) break;
  }

  return {
    exportedAt: new Date().toISOString(),
    truncated: false,
    counts: {
      tasks: tasks.length,
      focusSessions: focusSessions.length,
      learningEntries: learningEntries.length,
      trackerEvents: trackerEvents.length,
      messagesAuthored: authored.length,
      directMessagesReceived: received.length,
    },
    profile: {
      id: Number(user.id),
      username: user.username,
      displayName: user.display_name,
      // The photo is included once, here; message entries reference the
      // sender instead of embedding the data-URL in every message.
      avatar: user.avatar ?? null,
      email: user.email ?? null,
      emailVerified: Boolean(user.email_verified),
      timezone: user.timezone,
      hideFromCompare: Boolean(user.hide_from_compare),
      autoTracking: user.auto_tracking == null ? null : Boolean(user.auto_tracking),
      shareActivity: user.share_activity == null ? null : Boolean(user.share_activity),
      soundsEnabled: user.sounds_enabled == null ? true : Boolean(user.sounds_enabled),
      createdAt: user.created_at,
    },
    tasks,
    focusSessions,
    learningEntries,
    trackerEvents,
    rooms: { memberships, owned: roomsOwned },
    messages: {
      authored,
      directMessagesReceived: received,
    },
    reportsFiled,
    blockedUsers: await listBlockedUsers(userId),
  };
}

/**
 * Deletes an account and its personal data. Owned rooms are transferred to the
 * earliest active member (moderators first). If no member is left, the room is
 * deleted with its messages. Documented in docs/DATA_RETENTION.md.
 */
export async function deleteUserAccount(userId) {
  return await transaction(async () => {
    const owned = await db.prepare('SELECT id FROM rooms WHERE owner_id = ?').all(userId);
    for (const room of owned) {
      const successor = await db
        .prepare(
          `SELECT user_id FROM room_members
           WHERE room_id = ? AND user_id <> ? AND banned = 0
           ORDER BY CASE role WHEN 'moderator' THEN 0 ELSE 1 END, joined_at ASC, user_id ASC
           LIMIT 1`,
        )
        .get(room.id, userId);
      if (successor) {
        await db.prepare('UPDATE rooms SET owner_id = ? WHERE id = ?').run(successor.user_id, room.id);
        await db.prepare("UPDATE room_members SET role = 'owner' WHERE room_id = ? AND user_id = ?").run(
          room.id,
          successor.user_id,
        );
      } else {
        await db.prepare('DELETE FROM rooms WHERE id = ?').run(room.id);
      }
    }
    const info = await db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    return Number(info.changes) > 0;
  });
}

export { shiftDays, shiftDayKey };
