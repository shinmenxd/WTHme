import express from 'express';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import * as store from './db.js';
import { DEFAULT_TIMEZONE, normalizeTimeZone } from './time.js';
import { createLogger } from './logger.js';
import { createMailer } from './mail.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.join(__dirname, '..');

// Read simple KEY=VALUE lines from .env, without replacing values already set.
function loadEnvFile() {
  const envFile = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envFile)) return;
  for (const rawLine of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const index = line.indexOf('=');
    if (index < 1) continue;
    const key = line.slice(0, index).trim();
    let value = line.slice(index + 1).trim();
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}
loadEnvFile();

const PORT = Number(process.env.WTHME_PORT ?? process.env.PORT) || 8787;
const HOST = process.env.HOST || '127.0.0.1';
const COOKIE_NAME = 'nook_session';
const SESSION_DAYS = 30;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const COOKIE_SECURE =
  process.env.COOKIE_SECURE === '1' || (IS_PRODUCTION && process.env.COOKIE_SECURE !== '0');
const TRUST_PROXY = process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true';
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT_DIR, 'data');
const ALLOWED_ORIGINS = new Set(
  String(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter(Boolean),
);
const AVATAR_PATTERN = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
// The app crops photos to a 256px JPEG (tens of KB). Anything far larger is
// not a profile photo, it is bandwidth amplification waiting to happen.
const AVATAR_MAX_LENGTH = 150_000;
const OAUTH_STATE_COOKIE = 'nook_oauth_state';
const APP_URL = String(process.env.APP_URL || process.env.WTHME_URL || '').replace(/\/+$/, '');
// The dev mail outbox serves live reset/verify tokens over HTTP, so it is
// off unless an operator explicitly turns it on for local work, and it can
// never be enabled in production or staging.
const IS_LOCAL_ENV =
  !process.env.NODE_ENV || process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';
const DEV_MAIL_OUTBOX_ENABLED =
  IS_LOCAL_ENV && (process.env.DEV_MAIL_OUTBOX === '1' || process.env.DEV_MAIL_OUTBOX === 'true');

// Password-reset, verification and OAuth links are built from APP_URL.
// Without it they would fall back to request headers, which an attacker can
// poison (Host / X-Forwarded-Host) to send victims to a look-alike site
// carrying a live token. Refuse to start a hosted deployment without it
// instead of warning and carrying on. Desktop local mode sets APP_URL
// itself, and plain local development may leave it unset.
if (!IS_LOCAL_ENV && !APP_URL) {
  console.error(
    'APP_URL is not set. Set APP_URL to the public address of this deployment ' +
      '(for example https://wthme.example.com) so password-reset, verification ' +
      'and sign-in links cannot be poisoned through request headers. Refusing to start.',
  );
  process.exit(1);
}
if (APP_URL) {
  let parsedAppUrl;
  try {
    parsedAppUrl = new URL(APP_URL);
  } catch {
    parsedAppUrl = null;
  }
  if (!parsedAppUrl || (parsedAppUrl.protocol !== 'http:' && parsedAppUrl.protocol !== 'https:')) {
    console.error(`APP_URL must be a full http(s) address, got: ${APP_URL}. Refusing to start.`);
    process.exit(1);
  }
}
const OAUTH_PROVIDERS = {
  google: {
    label: 'Google',
    clientId: process.env.GOOGLE_CLIENT_ID ?? '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
  },
  github: {
    label: 'GitHub',
    clientId: process.env.GITHUB_CLIENT_ID ?? '',
    clientSecret: process.env.GITHUB_CLIENT_SECRET ?? '',
  },
  discord: {
    label: 'Discord',
    clientId: process.env.DISCORD_CLIENT_ID ?? '',
    clientSecret: process.env.DISCORD_CLIENT_SECRET ?? '',
  },
};

const logger = createLogger(process.env);
const mailer = createMailer(process.env, DATA_DIR);

const app = express();
app.disable('x-powered-by');
if (TRUST_PROXY) app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

/* -------------------------- security middleware ----------------------- */

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "font-src 'self'",
  "media-src 'self' blob:",
  "connect-src 'self' ws: wss:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

app.use((req, res, next) => {
  res.set('Content-Security-Policy', CSP);
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('X-Frame-Options', 'DENY');
  res.set('Referrer-Policy', 'same-origin');
  res.set('Permissions-Policy', 'camera=(), geolocation=(), microphone=(self)');
  res.set('Cross-Origin-Opener-Policy', 'same-origin');
  res.set('X-Permitted-Cross-Domain-Policies', 'none');
  if (COOKIE_SECURE) res.set('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  next();
});

function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  // The browser tracker extension sends a chrome-extension:// (or
  // moz-extension://) Origin. Allow it only on the tracker ingest route,
  // which still requires the user's tracker token.
  if (
    req.path === '/api/tracker/activity' &&
    /^(chrome|moz)-extension:\/\//.test(String(origin))
  ) {
    return true;
  }
  if (ALLOWED_ORIGINS.size > 0) return ALLOWED_ORIGINS.has(String(origin).replace(/\/+$/, ''));
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

// Block cross-site form posts to the API (extra guard on top of SameSite cookies).
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.path.startsWith('/api') && !originAllowed(req)) {
    return res.status(403).json({ error: 'This request came from a different site.' });
  }
  return next();
});

// Structured request logging in production only (redacted, no query strings or cookies).
if (IS_PRODUCTION) {
  app.use((req, res, next) => {
    const startedAt = Date.now();
    res.on('finish', () => logger.http(req, res, Date.now() - startedAt));
    next();
  });
}

// Small fixed-window rate limiter.
function createRateLimiter({ windowMs, max }) {
  const buckets = new Map();
  return {
    check(key) {
      const now = Date.now();
      const current = buckets.get(key);
      if (!current || current.resetAt <= now) {
        if (buckets.size > 20_000) {
          for (const [bucketKey, bucket] of buckets) if (bucket.resetAt <= now) buckets.delete(bucketKey);
        }
        buckets.set(key, { count: 1, resetAt: now + windowMs });
        return true;
      }
      if (current.count >= max) return false;
      current.count += 1;
      return true;
    },
    reset() {
      buckets.clear();
    },
  };
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const limiters = {
  login: createRateLimiter({ windowMs: 10 * MINUTE, max: 20 }),
  // Rotating usernames from one address must not burn unbounded scrypt
  // CPU; the per-IP ceiling is high enough for a shared campus NAT.
  loginIp: createRateLimiter({ windowMs: 10 * MINUTE, max: 200 }),
  loginAccount: createRateLimiter({ windowMs: 10 * MINUTE, max: 30 }),
  reauth: createRateLimiter({ windowMs: 10 * MINUTE, max: 30 }),
  profileUpdate: createRateLimiter({ windowMs: MINUTE, max: 20 }),
  privacyUpdate: createRateLimiter({ windowMs: MINUTE, max: 20 }),
  sessionCreate: createRateLimiter({ windowMs: HOUR, max: 120 }),
  register: createRateLimiter({ windowMs: HOUR, max: 10 }),
  tracker: createRateLimiter({ windowMs: MINUTE, max: 180 }),
  chat: createRateLimiter({ windowMs: 10 * 1000, max: 15 }),
  roomCreate: createRateLimiter({ windowMs: HOUR, max: 10 }),
  inviteCreate: createRateLimiter({ windowMs: HOUR, max: 30 }),
  inviteAttempt: createRateLimiter({ windowMs: 10 * MINUTE, max: 30 }),
  report: createRateLimiter({ windowMs: HOUR, max: 10 }),
  publicShare: createRateLimiter({ windowMs: MINUTE, max: 120 }),
  forgot: createRateLimiter({ windowMs: 15 * MINUTE, max: 10 }),
  forgotTarget: createRateLimiter({ windowMs: HOUR, max: 5 }),
  emailChange: createRateLimiter({ windowMs: HOUR, max: 5 }),
  verifyAttempt: createRateLimiter({ windowMs: 10 * MINUTE, max: 20 }),
  trackerToken: createRateLimiter({ windowMs: HOUR, max: 30 }),
  roomMessages: createRateLimiter({ windowMs: MINUTE, max: 120 }),
  resetAttempt: createRateLimiter({ windowMs: 10 * MINUTE, max: 10 }),
  friendRequest: createRateLimiter({ windowMs: HOUR, max: 30 }),
  callDecline: createRateLimiter({ windowMs: 10 * 1000, max: 10 }),
  accountConfirmation: createRateLimiter({ windowMs: HOUR, max: 5 }),
};

function tooMany(res, key, limiter, message) {
  if (limiter.check(key)) return false;
  res.status(429).json({ error: message });
  return true;
}

/* ----------------------------- helpers ------------------------------- */

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

// Async scrypt: hashing runs on libuv's thread pool, never blocking the
// event loop (sync hashing let unauthenticated reset spam stall everyone).
// Same cost parameters as before, so existing hashes keep verifying.
function scryptAsync(password, salt, keyLength) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keyLength, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scryptAsync(password, salt, 64);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

async function verifyPassword(password, stored) {
  const [saltHex, hashHex] = String(stored || '').split(':');
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  if (expected.length === 0) return false;
  const actual = await scryptAsync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

// A well-formed but unmatched hash. Login verifies against this when the
// username does not exist (or has no password), so response timing does
// not reveal whether an account exists.
const DUMMY_PASSWORD_HASH = `${'00'.repeat(16)}:${'00'.repeat(64)}`;

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').slice(0, maxLength);
}

function cleanMessage(value, maxLength = 1000) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .trim()
    .slice(0, maxLength);
}

function cleanEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length < 5 || email.length > 254) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return null;
  return email;
}

function publicUser(row) {
  return {
    id: Number(row.id),
    username: row.username,
    displayName: row.display_name,
    avatar: row.avatar ?? null,
    hideFromCompare: Boolean(row.hide_from_compare),
    // Consent prefs: null until the user answers the permission prompt.
    autoTracking: row.auto_tracking == null ? null : Boolean(row.auto_tracking),
    shareActivity: row.share_activity == null ? null : Boolean(row.share_activity),
    soundsEnabled: row.sounds_enabled == null ? true : Boolean(row.sounds_enabled),
    email: row.email ?? null,
    emailVerified: Boolean(row.email_verified),
    timezone: normalizeTimeZone(row.timezone) || DEFAULT_TIMEZONE,
    isAdmin: row.role === 'admin',
    hasPassword: Boolean(row.password_hash),
  };
}

/**
 * Realtime payloads reference uploaded avatars by URL instead of embedding
 * the whole data-URL in every presence/lobby/typing message. The version
 * query changes with the photo, so browsers cache it safely. Remote
 * (OAuth) avatar URLs are already small and pass through unchanged.
 */
function avatarRef(userId, avatar) {
  if (typeof avatar !== 'string' || !avatar.startsWith('data:image/')) return avatar ?? null;
  return `/api/avatars/${userId}?v=${sha256(avatar).slice(0, 12)}`;
}

/** REST list payloads (friends, members, blocks) carry avatar refs too. */
function withAvatarRef(row) {
  return row ? { ...row, avatar: avatarRef(row.userId, row.avatar) } : row;
}

function messageWithAvatarRef(message) {
  return message
    ? { ...message, senderAvatar: avatarRef(message.senderId, message.senderAvatar) }
    : message;
}

function pageWithAvatarRefs(page) {
  return { ...page, messages: page.messages.map(messageWithAvatarRef) };
}

/**
 * Base for links that leave the server (reset/verify mail, OAuth callbacks).
 * APP_URL always wins when set, so request headers can never steer a link.
 * The header fallback exists only for local development without APP_URL, and
 * forwarded host/proto are honoured only when TRUST_PROXY says a proxy we
 * control is in front — never unconditionally.
 */
function cleanBaseUrl(req) {
  if (APP_URL) return APP_URL;
  if (TRUST_PROXY) {
    const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
    if (forwardedHost) return `${req.protocol}://${forwardedHost}`;
  }
  return `${req.protocol}://${req.get('host')}`;
}

async function currentAuth(req) {
  const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
  if (!token) return null;
  const tokenHash = sha256(token);
  const row = await store.getUserBySession(tokenHash);
  if (!row) return null;
  return {
    row,
    tokenHash,
    sessionId: row.session_public_id ?? null,
    suspended: store.isSuspended(row),
    user: publicUser(row),
  };
}

async function requireAuth(req, res, next) {
  const auth = await currentAuth(req);
  if (!auth) return res.status(401).json({ error: 'Please sign in.' });
  if (auth.suspended) return res.status(403).json({ error: 'This account is suspended.' });
  await store.touchSession(auth.tokenHash);
  req.authRow = auth.row;
  req.tokenHash = auth.tokenHash;
  req.sessionId = auth.sessionId;
  req.user = auth.user;
  return next();
}

function requireAdmin(req, res, next) {
  if (req.authRow?.role !== 'admin') return res.status(403).json({ error: 'Admin access is required.' });
  return next();
}

function suppliedCurrentPassword(req) {
  const value = req.body?.currentPassword ?? req.body?.password ?? req.headers['x-current-password'];
  return typeof value === 'string' ? value : '';
}

/**
 * Step-up check for actions that can turn a stolen session into permanent
 * account takeover. Accounts with a password must prove it again; OAuth-only
 * accounts must set a password first so there is something to prove.
 */
async function requireReauth(req, res) {
  if (tooMany(res, `reauth:${req.user.id}`, limiters.reauth, 'Too many password tries. Please wait and try again.')) return false;
  if (!req.authRow.password_hash) {
    res.status(403).json({
      error: 'Set a password first, then confirm it to continue.',
      code: 'reauth_required',
    });
    return false;
  }
  if (!(await verifyPassword(suppliedCurrentPassword(req), req.authRow.password_hash))) {
    res.status(403).json({
      error: 'Enter your current password to continue.',
      code: 'reauth_required',
    });
    return false;
  }
  return true;
}

async function notifyAccountChange(row, subject, text) {
  if (!row?.email || !row.email_verified) return false;
  return sendMailSafe({ to: row.email, subject, text }, 'account-change');
}

const CONFIRMATION_PURPOSES = {
  'set-password': 'set a password on your account',
  'delete-account': 'delete your account',
};

/**
 * Proof beyond the session for password-less (OAuth-only) accounts.
 * Setting the first password or deleting the account with a stolen
 * session alone would hand the attacker the very credential re-auth
 * checks, so these need a one-time code sent to the verified email.
 * Returns true only when a valid code was supplied (and consumed);
 * otherwise sends a fresh code when none was supplied and answers 403.
 */
async function requireAccountConfirmation(req, res, purpose) {
  const supplied = typeof req.body?.confirmationCode === 'string' ? req.body.confirmationCode.trim().toUpperCase() : '';
  if (supplied) {
    if (tooMany(res, `confirm:${req.user.id}`, limiters.verifyAttempt, 'Too many tries. Please wait and try again.')) return false;
    if (await store.consumeAccountConfirmation(req.user.id, purpose, sha256(supplied))) return true;
    res.status(403).json({
      error: 'That confirmation code is not correct or has expired. Please try again.',
      code: 'confirmation_required',
    });
    return false;
  }
  await sendAccountConfirmation(req, res, purpose);
  return false;
}

async function sendAccountConfirmation(req, res, purpose) {
  const row = req.authRow;
  if (!row.email || !row.email_verified) {
    res.status(403).json({
      error:
        'This account has no verified email address, so we cannot confirm this action safely. Sign in with your provider and verify an email address first.',
      code: 'confirmation_unavailable',
    });
    return false;
  }
  if (tooMany(res, `confirm-send:${req.user.id}`, limiters.accountConfirmation, 'Too many confirmation emails. Please wait and try again.')) return false;
  const code = crypto.randomBytes(6).toString('base64url').replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toUpperCase().padEnd(8, 'X');
  await store.createAccountConfirmation(req.user.id, purpose, sha256(code), Date.now() + 15 * MINUTE);
  const sent = await sendMailSafe(
    {
      to: row.email,
      subject: 'Confirm this action on your Wthme account',
      text: `Someone signed in to your Wthme account asked to ${CONFIRMATION_PURPOSES[purpose]}.\n\nYour confirmation code is: ${code}\n\nIt works for 15 minutes. If this was not you, do not share this code — sign in and sign out your other sessions.`,
    },
    'account-confirmation',
  );
  res.status(403).json({
    error: sent
      ? 'We sent a confirmation code to your verified email address. Enter it to continue.'
      : 'We could not send a confirmation code to your email address. Please try again later.',
    code: 'confirmation_required',
    confirmationSent: sent,
  });
  return sent;
}

/**
 * Close the live socket belonging to a revoked session. clientsByUser and
 * cleanupClient are defined with the realtime layer below; by the time any
 * request runs they are initialised.
 */
async function closeLiveClient(userId, { exceptTokenHash = null, onlyTokenHash = null, onlySessionId = null } = {}) {
  const client = clientsByUser.get(userId);
  if (!client) return false;
  if (exceptTokenHash && client.sessionTokenHash === exceptTokenHash) return false;
  if (onlyTokenHash && client.sessionTokenHash !== onlyTokenHash) return false;
  if (onlySessionId && client.sessionId !== onlySessionId) return false;
  client.status = idleStatus();
  detachedStatusByUser.delete(userId);
  try {
    client.ws.close(4001, 'Session revoked');
  } catch {
    // Already closed.
  }
  await cleanupClient(client);
  return true;
}

async function sessionTokenFor(res, userId, req) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000;
  await store.createSession(sha256(token), userId, expiresAt, {
    userAgent: req?.headers?.['user-agent'] || '',
    ip: req?.ip || '',
  });
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: COOKIE_SECURE,
    path: '/',
    maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000,
  });
}

function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME, { httpOnly: true, sameSite: 'lax', secure: COOKIE_SECURE, path: '/' });
}

function newEmailToken() {
  const token = crypto.randomBytes(24).toString('base64url');
  return { token, hash: sha256(token) };
}

async function sendMailSafe(message, event) {
  try {
    const result = await mailer.send(message);
    if (!result.delivered) logger.warn('mail.not_delivered', { event, mode: result.mode });
    return result.delivered;
  } catch (error) {
    logger.error('mail.failed', { event }, error);
    return false;
  }
}

function resolveVoiceConfig() {
  const servers = [];
  const warnings = [];
  const stunUrls = String(
    process.env.STUN_URLS || 'stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302',
  )
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (stunUrls.length > 0) servers.push({ urls: stunUrls });

  const turnUrls = String(process.env.TURN_URL || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  let turnConfigured = false;
  if (turnUrls.length > 0) {
    const validUrls = turnUrls.filter((url) => /^turns?:/i.test(url));
    if (validUrls.length !== turnUrls.length) {
      warnings.push('Some TURN URLs are invalid. They must start with turn: or turns:.');
    }
    const secret = process.env.TURN_SECRET || '';
    if (validUrls.length > 0 && secret) {
      turnConfigured = true;
    } else if (validUrls.length > 0 && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
      turnConfigured = true;
    } else if (validUrls.length > 0) {
      warnings.push('TURN_URL is set but no TURN secret or TURN username/credential is configured.');
    }
    if (turnConfigured) {
      const ttl = Math.min(86_400, Math.max(60, Number(process.env.TURN_TTL_SECONDS) || 3600));
      servers.push({ kind: 'turn', validUrls, ttl, secret });
    }
  } else {
    warnings.push('No TURN server is configured. Calls may fail on strict networks or mobile data.');
  }
  return { servers, turnConfigured, warnings, stunUrls, turnUrls };
}

function voiceIceServers(user, resolved = resolveVoiceConfig()) {
  const out = [];
  if (resolved.stunUrls.length > 0) out.push({ urls: resolved.stunUrls });
  for (const entry of resolved.servers) {
    if (entry.kind !== 'turn') continue;
    if (entry.secret) {
      const username = `${Math.floor(Date.now() / 1000) + entry.ttl}:${user.id}`;
      const credential = crypto.createHmac('sha1', entry.secret).update(username).digest('base64');
      out.push({ urls: entry.validUrls, username, credential });
    } else if (process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
      out.push({
        urls: entry.validUrls,
        username: process.env.TURN_USERNAME,
        credential: process.env.TURN_CREDENTIAL,
      });
    }
  }
  return out;
}

/* ------------------------------- auth -------------------------------- */

app.post('/api/auth/register', async (req, res) => {
  const username = cleanText(req.body?.username, 20).toLowerCase();
  const displayName = cleanText(req.body?.displayName, 32);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const rawEmail = req.body?.email;
  let email = null;
  if (rawEmail != null && rawEmail !== '') {
    email = cleanEmail(rawEmail);
    if (!email) return res.status(400).json({ error: 'Please enter a valid email address.' });
  }
  const timezone = normalizeTimeZone(req.body?.timezone) || DEFAULT_TIMEZONE;

  if (!/^[a-z0-9_]{3,20}$/.test(username)) {
    return res
      .status(400)
      .json({ error: 'Username must be 3 to 20 characters using letters, numbers, or underscores.' });
  }
  if (!displayName) return res.status(400).json({ error: 'Please enter your name.' });
  if (password.length < 8 || password.length > 128) {
    return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  }
  if (await store.getUserByUsername(username)) {
    return res.status(409).json({ error: 'That username is already taken.' });
  }
  if (email && await store.getUserByEmail(email)) {
    return res.status(409).json({ error: 'That email is already used by another account.' });
  }
  // Rate-limit only real sign-up attempts: failed validation above must not
  // burn the shared campus-NAT budget for everyone behind one IP.
  if (tooMany(res, `register:${req.ip || 'unknown'}`, limiters.register, 'Too many sign-up tries. Please wait and try again.')) return;

  const user = await store.createUser({ username, displayName, passwordHash: await hashPassword(password), email, timezone });
  let emailVerificationSent = false;
  if (email) {
    const { token, hash } = newEmailToken();
    await store.setEmailWithVerificationToken(user.id, email, hash, Date.now() + 24 * HOUR);
    const link = `${cleanBaseUrl(req)}/?verifyEmail=${encodeURIComponent(token)}`;
    emailVerificationSent = await sendMailSafe(
      {
        to: email,
        subject: 'Verify your Wthme email',
        text: `Welcome to Wthme!\n\nVerify your email address by opening this link within 24 hours:\n${link}\n\nIf you did not create this account, you can ignore this message.`,
      },
      'verify-email',
    );
  }
  await sessionTokenFor(res, user.id, req);
  await broadcastPresence();
  return res.status(201).json({ user: publicUser(user), emailVerificationSent });
});

app.post('/api/auth/login', async (req, res) => {
  const username = cleanText(req.body?.username, 40).toLowerCase();
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (tooMany(res, `login:${req.ip || 'unknown'}:${username}`, limiters.login, 'Too many sign-in tries. Please wait 10 minutes and try again.')) return;
  if (tooMany(res, `login-ip:${req.ip || 'unknown'}`, limiters.loginIp, 'Too many sign-in tries. Please wait 10 minutes and try again.')) return;
  if (username && tooMany(res, `login-account:${username}`, limiters.loginAccount, 'Too many sign-in tries. Please wait 10 minutes and try again.')) return;
  const user = username ? await store.getUserByUsername(username) : null;

  // Always run one scrypt verify, even for unknown/password-less users,
  // so timing cannot be used to enumerate accounts.
  const passwordOk = await verifyPassword(password, user?.password_hash || DUMMY_PASSWORD_HASH);
  if (!user || !user.password_hash || !passwordOk) {
    return res.status(401).json({ error: 'Username or password is not correct.' });
  }
  if (store.isSuspended(user)) {
    return res.status(403).json({ error: 'This account is suspended. Contact the administrator.' });
  }
  await sessionTokenFor(res, user.id, req);
  return res.json({ user: publicUser(user) });
});

app.post('/api/auth/logout', async (req, res) => {
  const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
  if (token) {
    const tokenHash = sha256(token);
    const auth = await currentAuth(req);
    await store.deleteSession(tokenHash);
    if (auth) await closeLiveClient(auth.user.id, { onlyTokenHash: tokenHash });
  }
  clearSessionCookie(res);
  return res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

/* -------------------- email verification and recovery ---------------- */

app.post('/api/account/email', requireAuth, async (req, res) => {
  if (tooMany(res, `email:${req.user.id}`, limiters.emailChange, 'Too many email changes. Please wait and try again.')) return;
  if (!(await requireReauth(req, res))) return;
  const email = cleanEmail(req.body?.email);
  if (!email) return res.status(400).json({ error: 'Please enter a valid email address.' });
  const existing = await store.getUserByEmail(email);
  if (existing && Number(existing.id) !== req.user.id) {
    return res.status(409).json({ error: 'That email is already used by another account.' });
  }
  if (email === (req.authRow.email || null) && req.authRow.email_verified) {
    return res.json({ email, emailVerified: true, verificationSent: false });
  }
  const previousEmailRow = { ...req.authRow };
  const { token, hash } = newEmailToken();
  await store.setEmailWithVerificationToken(req.user.id, email, hash, Date.now() + 24 * HOUR);
  const link = `${cleanBaseUrl(req)}/?verifyEmail=${encodeURIComponent(token)}`;
  const verificationSent = await sendMailSafe(
    {
      to: email,
      subject: 'Verify your Wthme email',
      text: `Verify this email address for your Wthme account by opening this link within 24 hours:\n${link}`,
    },
    'verify-email',
  );
  if (previousEmailRow.email && previousEmailRow.email.toLowerCase() !== email) {
    await notifyAccountChange(
      previousEmailRow,
      'Your Wthme email address was changed',
      `The email address on your Wthme account was changed to ${email}.\n\nIf this was not you, sign in and change your password straight away.`,
    );
  }
  return res.json({ email, emailVerified: false, verificationSent });
});

app.post('/api/account/email/resend', requireAuth, async (req, res) => {
  if (tooMany(res, `email:${req.user.id}`, limiters.emailChange, 'Too many email requests. Please wait and try again.')) return;
  const row = await store.getUserById(req.user.id);
  if (!row?.email) return res.status(400).json({ error: 'Add an email address first.' });
  if (row.email_verified) return res.json({ ok: true, alreadyVerified: true });
  const { token, hash } = newEmailToken();
  await store.setEmailWithVerificationToken(req.user.id, row.email, hash, Date.now() + 24 * HOUR);
  const link = `${cleanBaseUrl(req)}/?verifyEmail=${encodeURIComponent(token)}`;
  const verificationSent = await sendMailSafe(
    {
      to: row.email,
      subject: 'Verify your Wthme email',
      text: `Verify this email address for your Wthme account by opening this link within 24 hours:\n${link}`,
    },
    'verify-email',
  );
  return res.json({ ok: true, verificationSent });
});

app.post('/api/auth/verify-email', async (req, res) => {
  if (tooMany(res, `verify:${req.ip || 'unknown'}`, limiters.verifyAttempt, 'Too many tries. Please wait and try again.')) return;
  const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  if (!token) return res.status(400).json({ error: 'This verification link is not valid.' });
  const user = await store.verifyEmailToken(sha256(token));
  if (!user) return res.status(400).json({ error: 'This verification link is invalid or has expired.' });
  return res.json({ ok: true });
});

app.post('/api/auth/forgot-password', async (req, res) => {
  if (tooMany(res, `forgot:${req.ip || 'unknown'}`, limiters.forgot, 'Too many reset requests. Please wait and try again.')) return;
  const email = cleanEmail(req.body?.email);
  // Always answer the same way so this endpoint does not reveal accounts.
  const generic = { ok: true, message: 'If an account uses that email, a reset link has been sent.' };
  if (!email) return res.json(generic);
  if (!limiters.forgotTarget.check(`forgot:${email}`)) return res.json(generic);
  const user = await store.getUserByEmail(email);
  if (user && user.email_verified) {
    const token = crypto.randomBytes(32).toString('base64url');
    await store.setPasswordResetToken(user.id, sha256(token), Date.now() + HOUR);
    const link = `${cleanBaseUrl(req)}/reset-password?token=${encodeURIComponent(token)}`;
    await sendMailSafe(
      {
        to: user.email,
        subject: 'Reset your Wthme password',
        text: `Someone asked to reset the password for your Wthme account.\n\nOpen this link within 1 hour to choose a new password:\n${link}\n\nIf this was not you, ignore this message. Your password has not changed.`,
      },
      'password-reset',
    );
  }
  return res.json(generic);
});

app.get('/api/auth/reset-password/:token', async (req, res) => {
  const token = String(req.params.token || '');
  if (token.length < 16 || !await store.findPasswordResetUser(sha256(token))) {
    return res.status(400).json({ valid: false, error: 'This reset link is invalid or has expired.' });
  }
  return res.json({ valid: true });
});

app.post('/api/auth/reset-password', async (req, res) => {
  if (tooMany(res, `reset:${req.ip || 'unknown'}`, limiters.resetAttempt, 'Too many reset tries. Please wait and try again.')) return;
  const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (password.length < 8 || password.length > 128) {
    return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  }
  if (token.length < 16) {
    return res.status(400).json({ error: 'This reset link is invalid or has expired.' });
  }
  // Validate the token before paying for a password hash: garbage tokens
  // must cost a cheap lookup, not a scrypt run.
  if (!await store.findPasswordResetUser(sha256(token))) {
    return res.status(400).json({ error: 'This reset link is invalid or has expired.' });
  }
  const userId = await store.consumePasswordReset(sha256(token), await hashPassword(password));
  if (!userId) return res.status(400).json({ error: 'This reset link is invalid or has expired.' });
  await store.deleteAllUserSessions(userId);
  await closeLiveClient(userId);
  await notifyAccountChange(
    await store.getUserById(userId),
    'Your Wthme password was reset',
    'Your Wthme password was just reset and all signed-in sessions were signed out.\n\nIf this was not you, reset your password again straight away.',
  );
  return res.json({ ok: true });
});

app.post('/api/account/confirmation', requireAuth, async (req, res) => {
  const purpose = typeof req.body?.purpose === 'string' ? req.body.purpose : '';
  if (!Object.hasOwn(CONFIRMATION_PURPOSES, purpose)) {
    return res.status(400).json({ error: 'Unknown confirmation purpose.' });
  }
  if (req.authRow.password_hash) {
    return res.json({ ok: true, confirmationSent: false, notNeeded: true });
  }
  await sendAccountConfirmation(req, res, purpose);
  return undefined;
});

app.post('/api/account/password', requireAuth, async (req, res) => {
  const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
  if (newPassword.length < 8 || newPassword.length > 128) {
    return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  }
  if (req.authRow.password_hash) {
    if (!(await verifyPassword(currentPassword, req.authRow.password_hash))) {
      return res.status(400).json({ error: 'Current password is not correct.' });
    }
  } else if (!(await requireAccountConfirmation(req, res, 'set-password'))) {
    // First password on an OAuth-only account: a session alone is not
    // proof, or a stolen session could mint the credential that then
    // satisfies every re-auth gate.
    return undefined;
  }
  await store.updatePasswordHash(req.user.id, await hashPassword(newPassword));
  const revoked = await store.deleteOtherSessions(req.user.id, req.tokenHash);
  await closeLiveClient(req.user.id, { exceptTokenHash: req.tokenHash });
  await notifyAccountChange(
    req.authRow,
    'Your Wthme password was changed',
    'Your Wthme password was just changed and other signed-in sessions were signed out.\n\nIf this was not you, reset your password straight away.',
  );
  return res.json({ ok: true, revokedOtherSessions: revoked });
});

/* ------------------------- sessions / devices ------------------------ */

app.get('/api/account/sessions', requireAuth, async (req, res) => {
  const sessions = (await store.listSessions(req.user.id)).map((session) => ({
    ...session,
    current: session.id === req.sessionId,
  }));
  res.json({ sessions });
});

app.delete('/api/account/sessions/others', requireAuth, async (req, res) => {
  if (!(await requireReauth(req, res))) return;
  const revoked = await store.deleteOtherSessions(req.user.id, req.tokenHash);
  await closeLiveClient(req.user.id, { exceptTokenHash: req.tokenHash });
  return res.json({ ok: true, revoked });
});

app.delete('/api/account/sessions/:id', requireAuth, async (req, res) => {
  // Signing out the current session is always allowed; revoking a different
  // session is a sensitive action and needs the current password.
  if (req.params.id !== req.sessionId && !(await requireReauth(req, res))) return;
  const removed = await store.deleteSessionByPublicId(req.user.id, String(req.params.id));
  if (!removed) return res.status(404).json({ error: 'Session not found.' });
  await closeLiveClient(req.user.id, { onlySessionId: String(req.params.id) });
  if (req.params.id === req.sessionId) clearSessionCookie(res);
  return res.json({ ok: true, signedOutCurrent: req.params.id === req.sessionId });
});

app.delete('/api/account/sessions', requireAuth, async (req, res) => {
  if (!(await requireReauth(req, res))) return;
  const revoked = await store.deleteAllUserSessions(req.user.id);
  await closeLiveClient(req.user.id);
  clearSessionCookie(res);
  return res.json({ ok: true, revoked });
});

/* --------------------- export and delete account --------------------- */

async function exportAccount(req, res) {
  if (!(await requireReauth(req, res))) return;
  const data = await store.exportUserData(req.user.id);
  if (!data) return res.status(404).json({ error: 'Account not found.' });
  // The owner's photo travels once in profile; per-message sender photos
  // become refs so a long history does not replicate data-URLs.
  data.messages.authored = data.messages.authored.map(messageWithAvatarRef);
  data.messages.directMessagesReceived = data.messages.directMessagesReceived.map(messageWithAvatarRef);
  data.blockedUsers = data.blockedUsers.map(withAvatarRef);
  res.setHeader('Content-Disposition', `attachment; filename="wthme-export-${req.user.username}.json"`);
  res.setHeader('Cache-Control', 'no-store');
  return res.json(data);
}

app.get('/api/account/export', requireAuth, exportAccount);
app.post('/api/account/export', requireAuth, exportAccount);

app.delete('/api/account', requireAuth, async (req, res) => {
  const confirmation = cleanText(req.body?.confirmation, 40).toLowerCase();
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (confirmation !== req.authRow.username.toLowerCase()) {
    return res.status(400).json({ error: 'Type your username exactly to confirm account deletion.' });
  }
  if (req.authRow.password_hash) {
    if (!(await verifyPassword(password, req.authRow.password_hash))) {
      return res.status(400).json({ error: 'Password is not correct.' });
    }
  } else if (!(await requireAccountConfirmation(req, res, 'delete-account'))) {
    return undefined;
  }
  const userId = req.user.id;
  const client = clientsByUser.get(userId);
  if (client) {
    try {
      client.ws.close(4001, 'Account deleted');
    } catch {
      // Already closed.
    }
    await cleanupClient(client);
  }
  await store.deleteUserAccount(userId);
  clearSessionCookie(res);
  await broadcastLobby();
  await broadcastPresence();
  return res.json({ ok: true });
});

/* --------------------------- Google / GitHub sign-in ------------------ */

class OAuthUserError extends Error {}

function oauthReady(provider) {
  const config = OAUTH_PROVIDERS[provider];
  return Boolean(config && config.clientId && config.clientSecret);
}

function oauthBaseUrl(req) {
  // Same rules as mail links: APP_URL first, forwarded headers only behind
  // a trusted proxy. (Express already applies X-Forwarded-Proto to
  // req.protocol when trust proxy is on.)
  return cleanBaseUrl(req);
}

function oauthRedirectUri(req, provider) {
  return `${oauthBaseUrl(req)}/api/auth/${provider}/callback`;
}

function oauthErrorRedirect(res, message) {
  return res.redirect(`/?authError=${encodeURIComponent(message)}`);
}

function httpsUrl(value) {
  return typeof value === 'string' && value.startsWith('https://') && value.length <= 500 ? value : null;
}

async function fetchJson(url, options) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`Request to ${url} failed with status ${response.status}`);
  return data;
}

async function fetchGoogleProfile(code, redirectUri, config) {
  const token = await fetchJson('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      code,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }).toString(),
  });
  if (!token?.access_token) throw new Error('Google did not return an access token.');

  const info = await fetchJson('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${token.access_token}`, Accept: 'application/json' },
  });
  if (!info?.sub) throw new Error('Google did not return a profile.');

  const email = info.email_verified && info.email ? String(info.email).toLowerCase() : null;
  return {
    providerId: String(info.sub),
    email,
    name: info.name || '',
    usernameHint: email ? email.split('@')[0] : info.name || 'user',
    avatar: httpsUrl(info.picture),
  };
}

async function fetchGithubProfile(code, redirectUri, config) {
  const token = await fetchJson('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      code,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: redirectUri,
    }).toString(),
  });
  if (token?.error) throw new Error(token.error_description || token.error);
  if (!token?.access_token) throw new Error('GitHub did not return an access token.');

  const headers = {
    Authorization: `Bearer ${token.access_token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Wthme',
  };
  const info = await fetchJson('https://api.github.com/user', { headers });
  if (!info?.id) throw new Error('GitHub did not return a profile.');

  // Use a verified email only, so nobody can claim another person's address.
  let email = null;
  try {
    const emails = await fetchJson('https://api.github.com/user/emails', { headers });
    if (Array.isArray(emails)) {
      const picked =
        emails.find((item) => item?.primary && item?.verified && item?.email) ||
        emails.find((item) => item?.verified && item?.email);
      if (picked) email = String(picked.email).toLowerCase();
    }
  } catch {
    email = null;
  }

  return {
    providerId: String(info.id),
    email,
    name: info.name || info.login || '',
    usernameHint: info.login || 'user',
    avatar: httpsUrl(info.avatar_url),
  };
}

async function fetchDiscordProfile(code, redirectUri, config) {
  const token = await fetchJson('https://discord.com/api/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
    }).toString(),
  });
  if (!token?.access_token) throw new Error('Discord did not return an access token.');

  const info = await fetchJson('https://discord.com/api/users/@me', {
    headers: { Authorization: `Bearer ${token.access_token}`, Accept: 'application/json' },
  });
  if (!info?.id) throw new Error('Discord did not return a profile.');

  const email = info.verified && info.email ? String(info.email).toLowerCase() : null;
  const avatar = info.avatar
    ? httpsUrl(`https://cdn.discordapp.com/avatars/${info.id}/${info.avatar}.png?size=256`)
    : null;
  return {
    providerId: String(info.id),
    email,
    name: info.global_name || info.username || '',
    usernameHint: info.username || 'user',
    avatar,
  };
}

async function uniqueUsername(hint) {
  let base = String(hint || '')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (base.length < 3) base = `user_${base}`;
  base = base.slice(0, 16);
  let candidate = base;
  let counter = 1;
  while (await store.getUserByUsername(candidate)) {
    counter += 1;
    const suffix = String(counter);
    candidate = `${base.slice(0, 20 - suffix.length)}${suffix}`;
  }
  return candidate;
}

async function resolveOAuthUser(provider, profile) {
  const linked = await store.getUserByOAuth(provider, profile.providerId);
  if (linked) return linked;

  if (profile.email) {
    const byEmail = await store.getUserByEmail(profile.email);
    if (byEmail) {
      const existingId =
        provider === 'google'
          ? byEmail.google_id
          : provider === 'github'
            ? byEmail.github_id
            : byEmail.discord_id;
      if (existingId && existingId !== profile.providerId) {
        throw new OAuthUserError('This email is already linked to a different sign-in.');
      }
      // linkOAuth marks a matching claimed email verified and, when it was
      // unverified, removes the old password/sessions/tokens so a squatter
      // cannot keep access after the real owner signs in with the provider.
      const hadPassword = Boolean(byEmail.password_hash);
      const linkedUser = await store.linkOAuth(byEmail.id, provider, profile.providerId, profile.email, profile.avatar);
      if (hadPassword && !linkedUser.password_hash) {
        // The pre-verification password was wiped (possible squat): its
        // sessions are already deleted, close any live socket too and
        // tell the verified owner what happened.
        await closeLiveClient(byEmail.id);
        void notifyAccountChange(
          linkedUser,
          'Your Wthme account was secured',
          'You signed in with a provider for this email address, so the password that was set before this email was verified has been removed and other sessions were signed out.\n\nIf you want a password, set a new one from your account settings.',
        );
      }
      return linkedUser;
    }
  }

  const username = await uniqueUsername(profile.usernameHint);
  return await store.createOAuthUser({
    username,
    displayName: cleanText(profile.name, 32) || username,
    email: profile.email,
    emailVerified: Boolean(profile.email),
    provider,
    providerId: profile.providerId,
    avatar: profile.avatar,
  });
}

app.get('/api/auth/providers', (req, res) => {
  res.json({
    google: oauthReady('google'),
    github: oauthReady('github'),
    discord: oauthReady('discord'),
  });
});

app.get('/api/auth/:provider/start', (req, res) => {
  const provider = req.params.provider;
  if (!Object.hasOwn(OAUTH_PROVIDERS, provider)) return res.status(404).json({ error: 'Not found.' });
  const config = OAUTH_PROVIDERS[provider];
  if (!oauthReady(provider)) {
    return oauthErrorRedirect(res, `${config.label} sign-in is not set up yet.`);
  }

  const state = crypto.randomBytes(24).toString('base64url');
  res.cookie(OAUTH_STATE_COOKIE, `${provider}.${state}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: COOKIE_SECURE,
    path: '/api/auth',
    maxAge: 10 * 60 * 1000,
  });

  const redirectUri = oauthRedirectUri(req, provider);
  const authUrls = {
    google: 'https://accounts.google.com/o/oauth2/v2/auth',
    github: 'https://github.com/login/oauth/authorize',
    discord: 'https://discord.com/oauth2/authorize',
  };
  const scopes = {
    google: 'openid email profile',
    github: 'read:user user:email',
    discord: 'identify email',
  };
  const url = new URL(authUrls[provider]);
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', scopes[provider]);
  url.searchParams.set('state', state);
  if (provider === 'google') url.searchParams.set('prompt', 'select_account');
  if (provider === 'discord') url.searchParams.set('prompt', 'consent');
  return res.redirect(url.toString());
});

app.get('/api/auth/:provider/callback', async (req, res) => {
  const provider = req.params.provider;
  if (!Object.hasOwn(OAUTH_PROVIDERS, provider)) return res.status(404).json({ error: 'Not found.' });
  const config = OAUTH_PROVIDERS[provider];

  const stateCookie = parseCookies(req.headers.cookie)[OAUTH_STATE_COOKIE] || '';
  res.clearCookie(OAUTH_STATE_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    secure: COOKIE_SECURE,
    path: '/api/auth',
  });

  if (typeof req.query.error === 'string') return oauthErrorRedirect(res, 'Sign-in was cancelled.');
  if (!oauthReady(provider)) return oauthErrorRedirect(res, `${config.label} sign-in is not set up yet.`);

  const state = typeof req.query.state === 'string' ? req.query.state : '';
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const [cookieProvider, cookieState = ''] = stateCookie.split('.');
  const stateOk =
    cookieProvider === provider &&
    state.length > 0 &&
    cookieState.length === state.length &&
    crypto.timingSafeEqual(Buffer.from(cookieState), Buffer.from(state));
  if (!code || !stateOk) {
    return oauthErrorRedirect(res, 'Sign-in link expired. Please try again.');
  }

  try {
    const redirectUri = oauthRedirectUri(req, provider);
    const profile =
      provider === 'google'
        ? await fetchGoogleProfile(code, redirectUri, config)
        : provider === 'github'
          ? await fetchGithubProfile(code, redirectUri, config)
          : await fetchDiscordProfile(code, redirectUri, config);
    const user = await resolveOAuthUser(provider, profile);
    if (store.isSuspended(user)) {
      return oauthErrorRedirect(res, 'This account is suspended. Contact the administrator.');
    }
    await sessionTokenFor(res, user.id, req);
    await broadcastPresence();
    return res.redirect('/');
  } catch (error) {
    logger.error('oauth.failed', { provider }, error);
    return oauthErrorRedirect(
      res,
      error instanceof OAuthUserError
        ? error.message
        : `${config.label} sign-in did not work. Please try again.`,
    );
  }
});

/* ------------------------------ avatars ------------------------------ */

// Serves an uploaded avatar once, cacheable, instead of replicating its
// data-URL through every realtime payload. Sign-in required, like the
// presence data that references it.
app.get('/api/avatars/:userId', requireAuth, async (req, res) => {
  const userId = Number(req.params.userId);
  if (!Number.isInteger(userId) || userId < 1) return res.status(404).json({ error: 'Not found.' });
  const row = await store.getUserById(userId);
  const avatar = row?.avatar;
  if (typeof avatar !== 'string' || !avatar.startsWith('data:image/')) {
    return res.status(404).json({ error: 'Not found.' });
  }
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(avatar);
  if (!match) return res.status(404).json({ error: 'Not found.' });
  const etag = `"${sha256(avatar).slice(0, 32)}"`;
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', 'private, max-age=86400, immutable');
  if (req.headers['if-none-match'] === etag) return res.status(304).end();
  res.setHeader('Content-Type', match[1]);
  return res.send(Buffer.from(match[2], 'base64'));
});

/* ------------------------------ profile ------------------------------ */

app.patch('/api/profile', requireAuth, async (req, res) => {
  if (tooMany(res, `profile:${req.user.id}`, limiters.profileUpdate, 'Too many profile updates. Please wait a moment.')) return;
  const current = await store.getUserById(req.user.id);
  if (!current) return res.status(401).json({ error: 'Please sign in.' });

  const username =
    req.body?.username !== undefined ? cleanText(req.body.username, 20).toLowerCase() : current.username;
  const displayName =
    req.body?.displayName !== undefined ? cleanText(req.body.displayName, 32) : current.display_name;
  let avatar = current.avatar ?? null;
  let timezone = current.timezone;

  if (req.body?.timezone !== undefined) {
    const nextZone = normalizeTimeZone(req.body.timezone);
    if (!nextZone) return res.status(400).json({ error: 'Choose a valid timezone.' });
    timezone = nextZone;
  }

  if (req.body?.avatar !== undefined) {
    if (req.body.avatar === null || req.body.avatar === '') {
      avatar = null;
    } else if (req.body.avatar === current.avatar) {
      // Unchanged photo re-sent by the profile form; keep it even if it
      // predates the size cap below.
      avatar = current.avatar;
    } else if (
      typeof req.body.avatar === 'string' &&
      req.body.avatar.length <= AVATAR_MAX_LENGTH &&
      AVATAR_PATTERN.test(req.body.avatar)
    ) {
      avatar = req.body.avatar;
    } else {
      return res
        .status(400)
        .json({ error: 'That photo is too large. Choose a smaller PNG, JPG, or WebP image.' });
    }
  }

  if (!/^[a-z0-9_]{3,20}$/.test(username)) {
    return res
      .status(400)
      .json({ error: 'Username must be 3 to 20 characters using letters, numbers, or underscores.' });
  }
  if (!displayName) return res.status(400).json({ error: 'Please enter your name.' });

  const taken = await store.getUserByUsername(username);
  if (taken && Number(taken.id) !== req.user.id) {
    return res.status(409).json({ error: 'That username is already taken.' });
  }

  if (req.body?.hideFromCompare !== undefined && typeof req.body.hideFromCompare !== 'boolean') {
    return res.status(400).json({ error: 'Send hideFromCompare as true or false.' });
  }

  await store.updateUserProfile(req.user.id, { username, displayName, avatar, timezone });
  if (req.body?.hideFromCompare !== undefined) {
    await store.setUserPrivacy(req.user.id, { hideFromCompare: req.body.hideFromCompare });
  }
  const updated = publicUser(await store.getUserById(req.user.id));
  updateConnectedProfile(updated);
  return res.json({ user: updated });
});

/**
 * Consent prefs: auto-tracking (PC tracker / browser helper recording),
 * sharing live activity with rooms, and timer sounds. Both tracking and
 * sharing stay off until the user explicitly allows them here.
 */
app.patch('/api/account/privacy', requireAuth, async (req, res) => {
  if (tooMany(res, `privacy:${req.user.id}`, limiters.privacyUpdate, 'Too many updates. Please wait a moment.')) return;
  const input = {};
  for (const field of ['autoTracking', 'shareActivity', 'soundsEnabled']) {
    if (req.body?.[field] !== undefined) {
      if (typeof req.body[field] !== 'boolean') {
        return res.status(400).json({ error: `Send ${field} as true or false.` });
      }
      input[field] = req.body[field];
    }
  }
  if (Object.keys(input).length === 0) {
    return res.status(400).json({ error: 'Nothing to update.' });
  }
  const updated = publicUser(await store.setUserConsent(req.user.id, input));
  // Apply at once to the live connection: turning sharing off hides the
  // running watch from everyone else right away, detached watch included.
  const client = clientsByUser.get(req.user.id);
  if (client) client.shareActivity = updated.shareActivity === true;
  if (updated.shareActivity !== true) detachedStatusByUser.delete(req.user.id);
  if (client?.roomId != null) await broadcastRoomState(client.roomId);
  await broadcastLobby();
  await broadcastPresence();
  return res.json({ user: updated });
});

/* ----------------------------- dashboard ----------------------------- */

app.get('/api/dashboard', requireAuth, async (req, res) => {
  res.json(await store.getDashboard(req.user.id, new Date(), req.user.timezone));
});

app.get('/api/stats/daily', requireAuth, async (req, res) => {
  const days = Number(req.query.days) || 7;
  res.json(await store.getDailyStats(req.user.id, days, new Date(), req.user.timezone));
});

/* ------------------------------- tasks ------------------------------- */

app.get('/api/tasks', requireAuth, async (req, res) => {
  res.json({ tasks: await store.listTasks(req.user.id) });
});

app.post('/api/tasks', requireAuth, async (req, res) => {
  const title = cleanText(req.body?.title, 120);
  if (!title) return res.status(400).json({ error: 'Please enter a task.' });
  return res.status(201).json({ task: await store.createTask(req.user.id, title) });
});

app.patch('/api/tasks/:id', requireAuth, async (req, res) => {
  const taskId = Number(req.params.id);
  if (!Number.isInteger(taskId) || taskId < 1) return res.status(404).json({ error: 'Task not found.' });
  const existing = await store.getTask(req.user.id, taskId);
  if (!existing) return res.status(404).json({ error: 'Task not found.' });

  const wantsDone = req.body?.done !== undefined;
  const wantsTitle = req.body?.title !== undefined;
  if (!wantsDone && !wantsTitle) {
    return res.status(400).json({ error: 'Send a new title, or done as true or false.' });
  }
  if (wantsDone && typeof req.body.done !== 'boolean') {
    return res.status(400).json({ error: 'Send done as true or false.' });
  }
  if (wantsTitle) {
    const title = cleanText(req.body.title, 120);
    if (!title) return res.status(400).json({ error: 'Please enter a task.' });
    await store.updateTaskTitle(req.user.id, taskId, title);
  }

  const task = wantsDone
    ? await store.setTaskDone(req.user.id, taskId, req.body.done, new Date(), req.user.timezone)
    : await store.getTask(req.user.id, taskId);
  return res.json({ task, dashboard: await store.getDashboard(req.user.id, new Date(), req.user.timezone) });
});

app.delete('/api/tasks/:id', requireAuth, async (req, res) => {
  const taskId = Number(req.params.id);
  const removed = Number.isInteger(taskId) ? await store.removeTask(req.user.id, taskId) : false;
  if (!removed) return res.status(404).json({ error: 'Task not found.' });
  return res.json({ ok: true, dashboard: await store.getDashboard(req.user.id, new Date(), req.user.timezone) });
});

/* --------------------------- focus sessions -------------------------- */

app.post('/api/sessions', requireAuth, async (req, res) => {
  if (tooMany(res, `session:${req.user.id}`, limiters.sessionCreate, 'Too many sessions logged. Please wait and try again.')) return;
  let seconds;
  if (req.body?.durationSeconds != null) {
    const value = Number(req.body.durationSeconds);
    if (!Number.isInteger(value) || value < 60 || value > 4 * 60 * 60) {
      return res.status(400).json({ error: 'Log between 1 minute and 4 hours of focus time.' });
    }
    seconds = value;
  } else if (Number(req.body?.durationMinutes) === 25) {
    seconds = 25 * 60;
  } else {
    return res.status(400).json({ error: 'Log between 1 minute and 4 hours of focus time.' });
  }

  let taskId = null;
  if (req.body?.taskId != null) {
    const candidate = Number(req.body.taskId);
    const task = Number.isInteger(candidate) ? await store.getTask(req.user.id, candidate) : null;
    if (task) taskId = task.id;
  }

  const rawKey = req.body?.idempotencyKey;
  const idemKey =
    typeof rawKey === 'string' && /^[A-Za-z0-9:_-]{8,128}$/.test(rawKey) ? rawKey : null;
  const session = await store.logFocusSession(req.user.id, taskId, seconds, new Date(), {
    timeZone: req.user.timezone,
    idemKey,
  });
  return res.status(session.inserted === false ? 200 : 201).json({
    session,
    dashboard: await store.getDashboard(req.user.id, new Date(), req.user.timezone),
  });
});

/* ----------------------------- leaderboard --------------------------- */

app.get('/api/leaderboard', requireAuth, async (req, res) => {
  const requested = String(req.query.range ?? 'week');
  const range = ['today', 'week', 'all'].includes(requested) ? requested : 'week';
  const board = await store.getLeaderboard(range, new Date(), {
    limit: req.query.limit,
    offset: req.query.offset,
    viewerId: req.user.id,
  });
  const withAvatar = (row) =>
    row ? { ...row, avatar: avatarRef(row.userId, row.avatar), isMe: row.userId === req.user.id } : null;
  res.json({
    range,
    rows: board.rows.map(withAvatar),
    total: board.total,
    limit: board.limit,
    offset: board.offset,
    me: withAvatar(board.me),
  });
});

/* ------------------------------ friends ------------------------------ */

function notifyFriendsUpdate(...userIds) {
  for (const uid of userIds) {
    const client = clientsByUser.get(Number(uid));
    if (client) send(client.ws, { type: 'friends.update' });
  }
}

app.get('/api/friends', requireAuth, async (req, res) => {
  const data = await store.listFriends(req.user.id);
  res.json({
    friends: data.friends.map(withAvatarRef),
    incoming: data.incoming.map(withAvatarRef),
    outgoing: data.outgoing.map(withAvatarRef),
  });
});

app.post('/api/friends/request', requireAuth, async (req, res) => {
  if (tooMany(res, `friend-request:${req.user.id}`, limiters.friendRequest, 'Too many friend requests. Please wait and try again.')) return;
  const result = await store.sendFriendRequest(req.user.id, req.body?.username);
  if (result.error) return res.status(result.status || 400).json({ error: result.error });
  notifyFriendsUpdate(req.user.id, result.targetId);
  return res.json({
    ok: true,
    accepted: Boolean(result.accepted),
    username: result.targetUsername,
  });
});

app.post('/api/friends/respond', requireAuth, async (req, res) => {
  const requesterId = Number(req.body?.userId);
  const accept = Boolean(req.body?.accept);
  if (!Number.isInteger(requesterId) || requesterId < 1) {
    return res.status(400).json({ error: 'Choose a valid friend request.' });
  }
  const updated = await store.respondFriendRequest(req.user.id, requesterId, accept);
  if (!updated) return res.status(404).json({ error: 'Friend request not found.' });
  notifyFriendsUpdate(req.user.id, requesterId);
  return res.json({ ok: true, accepted: accept });
});

app.delete('/api/friends/:userId', requireAuth, async (req, res) => {
  const otherId = Number(req.params.userId);
  if (!Number.isInteger(otherId) || otherId < 1) {
    return res.status(400).json({ error: 'Choose a person to remove.' });
  }
  const removed = await store.removeFriend(req.user.id, otherId);
  if (!removed) return res.status(404).json({ error: 'Friend not found.' });
  notifyFriendsUpdate(req.user.id, otherId);
  return res.json({ ok: true });
});

/* ----------------------- blocks, reports, moderation ----------------- */

app.get('/api/blocks', requireAuth, async (req, res) => {
  res.json({ blocked: (await store.listBlockedUsers(req.user.id)).map(withAvatarRef) });
});

app.post('/api/blocks', requireAuth, async (req, res) => {
  const targetId = Number(req.body?.userId);
  if (!Number.isInteger(targetId) || targetId < 1 || targetId === req.user.id) {
    return res.status(400).json({ error: 'Choose a person to block.' });
  }
  if (!await store.getUserById(targetId)) return res.status(404).json({ error: 'That person no longer has an account.' });
  await store.blockUser(req.user.id, targetId);
  await endDmCallBetween(req.user.id, targetId);
  severRoomVoiceBetween(req.user.id, targetId);
  await broadcastPresence();
  await broadcastLobby();
  const client = clientsByUser.get(req.user.id);
  if (client?.roomId != null) await broadcastRoomState(client.roomId);
  return res.json({ ok: true });
});

app.delete('/api/blocks/:userId', requireAuth, async (req, res) => {
  const targetId = Number(req.params.userId);
  if (!Number.isInteger(targetId)) return res.status(400).json({ error: 'Choose a person to unblock.' });
  await store.unblockUser(req.user.id, targetId);
  await broadcastPresence();
  return res.json({ ok: true });
});

const REPORT_REASONS = ['spam', 'harassment', 'abuse', 'inappropriate', 'impersonation', 'other'];

app.post('/api/reports', requireAuth, async (req, res) => {
  if (tooMany(res, `report:${req.user.id}`, limiters.report, 'Too many reports. Please wait and try again.')) return;
  const targetType = String(req.body?.targetType || '');
  if (!['user', 'message', 'room'].includes(targetType)) {
    return res.status(400).json({ error: 'Choose what you want to report.' });
  }
  const reason = String(req.body?.reason || '');
  if (!REPORT_REASONS.includes(reason)) {
    return res.status(400).json({ error: 'Choose a reason for the report.' });
  }
  const details = cleanText(req.body?.details, 500);
  const rawId = req.body?.targetId;
  let targetId;

  if (targetType === 'user') {
    const id = Number(rawId);
    if (!Number.isInteger(id) || id === req.user.id || !await store.getUserById(id)) {
      return res.status(404).json({ error: 'That person was not found.' });
    }
    targetId = String(id);
  } else if (targetType === 'message') {
    const id = Number(rawId);
    const message = Number.isInteger(id) ? await store.getMessage(id) : null;
    if (!message) return res.status(404).json({ error: 'That message was not found.' });
    // Reporter must be able to see the message: room member, or DM participant.
    let allowed = false;
    if (message.roomId != null) {
      const membership = await store.getMembership(message.roomId, req.user.id);
      allowed = Boolean(membership && !membership.banned);
    } else if (message.recipientId != null) {
      allowed = message.senderId === req.user.id || message.recipientId === req.user.id;
    }
    if (!allowed) return res.status(404).json({ error: 'That message was not found.' });
    targetId = String(id);
  } else {
    const id = Number(rawId);
    if (!Number.isInteger(id) || !await store.getRoomForUser(id, req.user.id)) {
      return res.status(404).json({ error: 'That room was not found.' });
    }
    targetId = String(id);
  }

  const report = await store.createReport({
    reporterId: req.user.id,
    targetType,
    targetId,
    reason,
    details,
  });
  return res.status(201).json({ ok: true, reportId: report.id });
});

app.get('/api/admin/reports', requireAuth, requireAdmin, async (req, res) => {
  const status = ['open', 'actioned', 'dismissed'].includes(String(req.query.status))
    ? String(req.query.status)
    : null;
  res.json({ reports: await store.listReports({ status }) });
});

async function deriveReportTarget(report, body) {
  if (report.targetType === 'user') {
    const id = Number(report.targetId);
    return { userId: Number.isInteger(id) ? id : null, roomId: null, message: null };
  }
  if (report.targetType === 'message') {
    const message = await store.getMessage(Number(report.targetId));
    return {
      userId: message ? message.senderId : null,
      roomId: message?.roomId ?? null,
      message,
    };
  }
  if (body?.userId != null) {
    const id = Number(body.userId);
    return { userId: Number.isInteger(id) ? id : null, roomId: Number(report.targetId) || null, message: null };
  }
  return { userId: null, roomId: Number(report.targetId) || null, message: null };
}

async function kickClientFromRoom(roomId, userId, reason) {
  await closeTimerSegment(roomId, userId);
  const client = clientsByUser.get(userId);
  if (!client || client.roomId !== roomId) return;
  const presence = roomPresence.get(roomId);
  if (client.callKey === `room:${roomId}`) leaveCall(client);
  client.roomId = null;
  if (presence) presence.delete(userId);
  send(client.ws, { type: 'room.removed', roomId, reason });
  await broadcastRoomState(roomId);
  await broadcastLobby();
  broadcastCalls();
}

async function disconnectUser(userId, code, reason) {
  await store.deleteAllUserSessions(userId);
  const client = clientsByUser.get(userId);
  if (!client) return;
  try {
    client.ws.close(code, reason);
  } catch {
    // Already closed.
  }
  await cleanupClient(client);
}

app.patch('/api/admin/reports/:id', requireAuth, requireAdmin, async (req, res) => {
  const reportId = Number(req.params.id);
  const report = Number.isInteger(reportId) ? await store.getReport(reportId) : null;
  if (!report) return res.status(404).json({ error: 'Report not found.' });
  const action = String(req.body?.action || '');
  const notes = cleanText(req.body?.notes, 300);
  const target = await deriveReportTarget(report, req.body);
  let status = 'actioned';
  let resolution = notes || action;

  switch (action) {
    case 'dismiss': {
      status = 'dismissed';
      resolution = notes || 'Dismissed';
      break;
    }
    case 'delete_message': {
      if (report.targetType !== 'message' || !target.message) {
        return res.status(400).json({ error: 'This report is not about a message.' });
      }
      await store.softDeleteMessage(target.message.id, req.user.id);
      resolution = notes || 'Message removed';
      break;
    }
    case 'suspend_user': {
      if (!target.userId) return res.status(400).json({ error: 'No user is attached to this report.' });
      const days = Math.min(365, Math.max(1, Number(req.body?.days) || 7));
      const until = new Date(Date.now() + days * 24 * HOUR).toISOString();
      await store.suspendUser(target.userId, until, notes || `Report #${report.id}`);
      await disconnectUser(target.userId, 4003, 'Account suspended');
      resolution = notes || `Suspended for ${days} days`;
      break;
    }
    case 'ban_from_room': {
      const roomId = Number(req.body?.roomId ?? target.roomId);
      const userId = target.userId ?? Number(req.body?.userId);
      if (!Number.isInteger(roomId) || !Number.isInteger(userId)) {
        return res.status(400).json({ error: 'Choose a room and a user to ban.' });
      }
      await store.banRoomMember(roomId, userId, req.user.id, notes || `Report #${report.id}`);
      await kickClientFromRoom(roomId, userId, 'You are banned from this room.');
      resolution = notes || 'Banned from room';
      break;
    }
    case 'remove_from_room': {
      const roomId = Number(req.body?.roomId ?? target.roomId);
      const userId = target.userId ?? Number(req.body?.userId);
      if (!Number.isInteger(roomId) || !Number.isInteger(userId)) {
        return res.status(400).json({ error: 'Choose a room and a user to remove.' });
      }
      await store.removeRoomMember(roomId, userId);
      await kickClientFromRoom(roomId, userId, 'You were removed from this room.');
      resolution = notes || 'Removed from room';
      break;
    }
    case 'resolve': {
      break;
    }
    default:
      return res.status(400).json({ error: 'Choose a moderation action.' });
  }

  const updated = await store.updateReport(report.id, {
    status,
    reviewedBy: req.user.id,
    resolution,
  });
  await store.addModerationLog({
    adminId: req.user.id,
    action,
    targetType: report.targetType,
    targetId: report.targetId,
    notes: resolution,
  });
  await broadcastPresence();
  await broadcastLobby();
  return res.json({ report: updated });
});

app.post('/api/admin/users/:id/suspend', requireAuth, requireAdmin, async (req, res) => {
  const userId = Number(req.params.id);
  const target = Number.isInteger(userId) ? await store.getUserById(userId) : null;
  if (!target) return res.status(404).json({ error: 'User not found.' });
  if (target.role === 'admin') return res.status(400).json({ error: 'Admins cannot be suspended.' });
  const days = Math.min(365, Math.max(1, Number(req.body?.days) || 7));
  const until = new Date(Date.now() + days * 24 * HOUR).toISOString();
  const reason = cleanText(req.body?.reason, 300) || 'Moderation action';
  await store.suspendUser(userId, until, reason);
  await disconnectUser(userId, 4003, 'Account suspended');
  await store.addModerationLog({ adminId: req.user.id, action: 'suspend_user', targetType: 'user', targetId: userId, notes: reason });
  return res.json({ ok: true, suspendedUntil: until });
});

app.post('/api/admin/users/:id/unsuspend', requireAuth, requireAdmin, async (req, res) => {
  const userId = Number(req.params.id);
  const target = Number.isInteger(userId) ? await store.getUserById(userId) : null;
  if (!target) return res.status(404).json({ error: 'User not found.' });
  await store.unsuspendUser(userId);
  await store.addModerationLog({ adminId: req.user.id, action: 'unsuspend_user', targetType: 'user', targetId: userId, notes: '' });
  return res.json({ ok: true });
});

/* ------------------------------- chat -------------------------------- */

app.get('/api/chat/messages', requireAuth, async (req, res) => {
  const withParam = String(req.query.with ?? '');
  if (!withParam || withParam === 'group') {
    return res.status(400).json({ error: 'Group chat is now room chat. Open a room to read its messages.' });
  }
  const recipientId = Number(withParam);
  if (!Number.isInteger(recipientId) || recipientId < 1) {
    return res.status(400).json({ error: 'Choose a friend to message.' });
  }
  if (recipientId === req.user.id) {
    return res.status(400).json({ error: 'Choose a friend to message.' });
  }
  if (!await store.getUserById(recipientId)) {
    return res.status(404).json({ error: 'That person no longer has an account.' });
  }
  if (await store.isBlockedBetween(req.user.id, recipientId)) {
    return res.status(403).json({ error: 'You cannot message this person.' });
  }
  return res.json(pageWithAvatarRefs(await store.listDmMessages(req.user.id, recipientId, req.query.limit, req.query.beforeId)));
});

/* ------------------------------- rooms ------------------------------- */

async function roomForMember(roomId, userId, res, { allowPublicNonMember = false } = {}) {
  const room = await store.getRoomForUser(roomId, userId);
  if (!room) {
    res.status(404).json({ error: 'Room not found.' });
    return null;
  }
  const membership = await store.getMembership(roomId, userId);
  const active = membership && !membership.banned;
  if (!active && !(allowPublicNonMember && room.visibility === 'public')) {
    res.status(403).json({ error: 'Join this room first.' });
    return null;
  }
  return { room, membership: active ? membership : null };
}

app.get('/api/rooms', requireAuth, async (req, res) => {
  res.json({ rooms: await store.listRoomsForUser(req.user.id) });
});

app.post('/api/rooms', requireAuth, async (req, res) => {
  if (tooMany(res, `room:${req.user.id}`, limiters.roomCreate, 'Too many rooms created. Please wait and try again.')) return;
  const name = cleanText(req.body?.name, 40);
  if (!name) return res.status(400).json({ error: 'Please enter a room name.' });
  const visibility = req.body?.visibility === 'private' ? 'private' : 'public';
  const room = await store.createRoom(name, req.user.id, visibility);
  await broadcastLobby();
  return res.status(201).json({ room: await store.getRoomForUser(room.id, req.user.id) });
});

app.get('/api/rooms/:id', requireAuth, async (req, res) => {
  const roomId = Number(req.params.id);
  if (!Number.isInteger(roomId) || roomId < 1) return res.status(404).json({ error: 'Room not found.' });
  const access = await roomForMember(roomId, req.user.id, res, { allowPublicNonMember: true });
  if (!access) return;
  const { room, membership } = access;
  const payload = { ...room, role: membership?.role ?? null, isMember: Boolean(membership) };
  if (membership) {
    const includeBanned = membership.role === 'owner' || membership.role === 'moderator';
    payload.members = (await store.listRoomMembers(roomId, { includeBanned })).map(withAvatarRef);
  }
  return res.json({ room: payload });
});

app.patch('/api/rooms/:id', requireAuth, async (req, res) => {
  const roomId = Number(req.params.id);
  if (!Number.isInteger(roomId) || roomId < 1) return res.status(404).json({ error: 'Room not found.' });
  const access = await roomForMember(roomId, req.user.id, res);
  if (!access) return;
  if (!['owner', 'moderator'].includes(access.membership.role)) {
    return res.status(403).json({ error: 'Only the room owner or a moderator can change room settings.' });
  }
  const updates = {};
  if (req.body?.name !== undefined) {
    const name = cleanText(req.body.name, 40);
    if (!name) return res.status(400).json({ error: 'Please enter a room name.' });
    updates.name = name;
  }
  if (req.body?.visibility !== undefined) {
    if (!['public', 'private'].includes(req.body.visibility)) {
      return res.status(400).json({ error: 'Visibility must be public or private.' });
    }
    if (
      access.room.visibility === 'private' &&
      req.body.visibility === 'public' &&
      access.membership.role !== 'owner'
    ) {
      return res.status(403).json({ error: 'Only the room owner can make a private room public.' });
    }
    updates.visibility = req.body.visibility;
  }
  if (Object.keys(updates).length === 0) return res.status(400).json({ error: 'Nothing to update.' });
  const updated = await store.updateRoom(roomId, updates);
  await broadcastRoomState(roomId);
  await broadcastLobby();
  return res.json({ room: { ...updated, role: access.membership.role } });
});

app.delete('/api/rooms/:id', requireAuth, async (req, res) => {
  const roomId = Number(req.params.id);
  if (!Number.isInteger(roomId) || roomId < 1) return res.status(404).json({ error: 'Room not found.' });
  const access = await roomForMember(roomId, req.user.id, res);
  if (!access) return;
  if (access.membership.role !== 'owner') {
    return res.status(403).json({ error: 'Only the room owner can delete this room.' });
  }
  const presence = roomPresence.get(roomId);
  if (presence) {
    for (const client of [...presence.values()]) {
      if (client.callKey === `room:${roomId}`) leaveCall(client);
      client.roomId = null;
      send(client.ws, { type: 'room.deleted', roomId });
    }
    roomPresence.delete(roomId);
  }
  await store.deleteRoom(roomId);
  await broadcastLobby();
  broadcastCalls();
  return res.json({ ok: true });
});

app.post('/api/rooms/:id/join', requireAuth, async (req, res) => {
  const roomId = Number(req.params.id);
  const room = Number.isInteger(roomId) ? await store.getRoom(roomId) : null;
  if (!room) return res.status(404).json({ error: 'Room not found.' });
  if (room.visibility !== 'public') {
    return res.status(403).json({ error: 'This room is private. Use an invite link to join.' });
  }
  const result = await store.joinRoom(roomId, req.user.id);
  if (result.error === 'banned') return res.status(403).json({ error: 'You are banned from this room.' });
  if (result.joined) {
    await broadcastLobby();
    await broadcastPresence();
  }
  return res.json({ room: await store.getRoomForUser(roomId, req.user.id), joined: result.joined });
});

app.post('/api/rooms/:id/leave', requireAuth, async (req, res) => {
  const roomId = Number(req.params.id);
  if (!Number.isInteger(roomId) || roomId < 1) return res.status(404).json({ error: 'Room not found.' });
  const result = await store.leaveRoom(roomId, req.user.id);
  if (result.error === 'owner') {
    return res.status(400).json({ error: 'Transfer ownership or delete the room before leaving.' });
  }
  if (!result.removed) return res.status(404).json({ error: 'You are not a member of this room.' });
  const client = clientsByUser.get(req.user.id);
  if (client && client.roomId === roomId) await removeFromRoom(client);
  await broadcastLobby();
  await broadcastPresence();
  return res.json({ ok: true });
});

app.get('/api/rooms/:id/members', requireAuth, async (req, res) => {
  const roomId = Number(req.params.id);
  if (!Number.isInteger(roomId) || roomId < 1) return res.status(404).json({ error: 'Room not found.' });
  const access = await roomForMember(roomId, req.user.id, res);
  if (!access) return;
  const includeBanned = ['owner', 'moderator'].includes(access.membership.role);
  return res.json({ members: (await store.listRoomMembers(roomId, { includeBanned })).map(withAvatarRef) });
});

app.patch('/api/rooms/:id/members/:userId', requireAuth, async (req, res) => {
  const roomId = Number(req.params.id);
  const targetId = Number(req.params.userId);
  const access = await roomForMember(roomId, req.user.id, res);
  if (!access) return;
  if (access.membership.role !== 'owner') {
    return res.status(403).json({ error: 'Only the room owner can change member roles.' });
  }
  const role = String(req.body?.role || '');
  if (!['moderator', 'member'].includes(role)) {
    return res.status(400).json({ error: 'Role must be moderator or member.' });
  }
  const updated = await store.setMemberRole(roomId, targetId, role);
  if (!updated) return res.status(400).json({ error: 'That member cannot be changed.' });
  await broadcastRoomState(roomId);
  return res.json({ membership: updated });
});

app.delete('/api/rooms/:id/members/:userId', requireAuth, async (req, res) => {
  const roomId = Number(req.params.id);
  const targetId = Number(req.params.userId);
  if (!Number.isInteger(targetId)) return res.status(404).json({ error: 'Member not found.' });
  const access = await roomForMember(roomId, req.user.id, res);
  if (!access) return;
  const actorRole = access.membership.role;
  if (!['owner', 'moderator'].includes(actorRole)) {
    return res.status(403).json({ error: 'Only the room owner or a moderator can remove members.' });
  }
  const target = await store.getMembership(roomId, targetId);
  if (!target || target.banned) return res.status(404).json({ error: 'That member was not found.' });
  if (target.role === 'owner') return res.status(403).json({ error: 'The room owner cannot be removed.' });
  if (actorRole === 'moderator' && target.role !== 'member') {
    return res.status(403).json({ error: 'A moderator can only remove regular members.' });
  }
  await store.removeRoomMember(roomId, targetId);
  await kickClientFromRoom(roomId, targetId, 'You were removed from this room.');
  await broadcastRoomState(roomId);
  await broadcastLobby();
  return res.json({ ok: true });
});

app.post('/api/rooms/:id/members/:userId/ban', requireAuth, async (req, res) => {
  const roomId = Number(req.params.id);
  const targetId = Number(req.params.userId);
  if (!Number.isInteger(targetId) || !await store.getUserById(targetId)) {
    return res.status(404).json({ error: 'That person was not found.' });
  }
  const access = await roomForMember(roomId, req.user.id, res);
  if (!access) return;
  const actorRole = access.membership.role;
  if (!['owner', 'moderator'].includes(actorRole)) {
    return res.status(403).json({ error: 'Only the room owner or a moderator can ban members.' });
  }
  const target = await store.getMembership(roomId, targetId);
  if (target?.role === 'owner' || Number(access.room.ownerId) === targetId) {
    return res.status(403).json({ error: 'The room owner cannot be banned.' });
  }
  if (target?.role === 'moderator' && actorRole !== 'owner') {
    return res.status(403).json({ error: 'Only the room owner can ban a moderator.' });
  }
  const banned = req.body?.banned !== false;
  if (banned && actorRole === 'moderator' && !target) {
    return res.status(403).json({ error: 'A moderator can only ban members of this room.' });
  }
  if (banned) {
    const reason = cleanText(req.body?.reason, 200);
    const result = await store.banRoomMember(roomId, targetId, req.user.id, reason);
    if (!result) return res.status(400).json({ error: 'That person cannot be banned.' });
    await kickClientFromRoom(roomId, targetId, 'You are banned from this room.');
    await broadcastRoomState(roomId);
    await broadcastLobby();
    return res.json({ banned: true, membership: result });
  }
  const unbanned = await store.unbanRoomMember(roomId, targetId);
  if (!unbanned) return res.status(400).json({ error: 'That person is not banned.' });
  await broadcastLobby();
  return res.json({ banned: false, membership: unbanned });
});

app.post('/api/rooms/:id/transfer', requireAuth, async (req, res) => {
  const roomId = Number(req.params.id);
  const access = await roomForMember(roomId, req.user.id, res);
  if (!access) return;
  if (access.membership.role !== 'owner') {
    return res.status(403).json({ error: 'Only the room owner can transfer ownership.' });
  }
  const targetId = Number(req.body?.userId);
  if (!Number.isInteger(targetId) || !await store.getMembership(roomId, targetId) || (await store.getMembership(roomId, targetId)).banned) {
    return res.status(400).json({ error: 'Choose an active member of this room.' });
  }
  const room = await store.transferRoomOwnership(roomId, targetId);
  if (!room) return res.status(400).json({ error: 'Could not transfer ownership.' });
  await broadcastRoomState(roomId);
  await broadcastLobby();
  return res.json({ room });
});

/* ------------------------------ invites ------------------------------ */

app.post('/api/rooms/:id/invites', requireAuth, async (req, res) => {
  const roomId = Number(req.params.id);
  const access = await roomForMember(roomId, req.user.id, res);
  if (!access) return;
  if (!['owner', 'moderator'].includes(access.membership.role)) {
    return res.status(403).json({ error: 'Only the room owner or a moderator can make invite links.' });
  }
  if (tooMany(res, `invite:${req.user.id}`, limiters.inviteCreate, 'Too many invite links. Please wait and try again.')) return;
  const expiresInHours = Math.min(24 * 30, Math.max(1, Number(req.body?.expiresInHours) || 24));
  let maxUses = null;
  if (req.body?.maxUses != null && req.body.maxUses !== '') {
    const value = Number(req.body.maxUses);
    if (!Number.isInteger(value) || value < 1 || value > 1000) {
      return res.status(400).json({ error: 'Maximum uses must be between 1 and 1000.' });
    }
    maxUses = value;
  }
  const result = await store.createRoomInvite(roomId, req.user.id, {
    expiresAt: Date.now() + expiresInHours * HOUR,
    maxUses,
  });
  return res.status(201).json({ invite: result.invite, token: result.token });
});

app.get('/api/rooms/:id/invites', requireAuth, async (req, res) => {
  const roomId = Number(req.params.id);
  const access = await roomForMember(roomId, req.user.id, res);
  if (!access) return;
  if (!['owner', 'moderator'].includes(access.membership.role)) {
    return res.status(403).json({ error: 'Only the room owner or a moderator can see invite links.' });
  }
  const invites = (await store.listRoomInvites(roomId)).map((invite) => ({
    ...invite,
    active: store.isInviteUsable(invite),
  }));
  return res.json({ invites });
});

app.delete('/api/rooms/:id/invites/:inviteId', requireAuth, async (req, res) => {
  const roomId = Number(req.params.id);
  const inviteId = Number(req.params.inviteId);
  const access = await roomForMember(roomId, req.user.id, res);
  if (!access) return;
  if (!['owner', 'moderator'].includes(access.membership.role)) {
    return res.status(403).json({ error: 'Only the room owner or a moderator can revoke invite links.' });
  }
  if (!Number.isInteger(inviteId) || !await store.revokeRoomInvite(roomId, inviteId)) {
    return res.status(404).json({ error: 'Invite not found or already revoked.' });
  }
  return res.json({ ok: true });
});

app.post('/api/invites/:token/accept', requireAuth, async (req, res) => {
  if (tooMany(res, `invite-accept:${req.user.id}`, limiters.inviteAttempt, 'Too many invite tries. Please wait and try again.')) return;
  const result = await store.acceptRoomInvite(String(req.params.token || ''), req.user.id);
  if (result.error === 'banned') return res.status(403).json({ error: 'You are banned from this room.' });
  if (result.error) return res.status(404).json({ error: 'This invite link is invalid, expired, or already used up.' });
  if (result.joined) {
    await broadcastLobby();
    await broadcastPresence();
  }
  return res.json({ room: result.room, joined: result.joined });
});

app.get('/api/rooms/:id/messages', requireAuth, async (req, res) => {
  const roomId = Number(req.params.id);
  if (!Number.isInteger(roomId) || roomId < 1) return res.status(404).json({ error: 'Room not found.' });
  if (tooMany(res, `room-msgs:${req.user.id}`, limiters.roomMessages, 'Too many requests. Please wait a moment.')) return;
  const access = await roomForMember(roomId, req.user.id, res);
  if (!access) return;
  return res.json(pageWithAvatarRefs(await store.listRoomMessages(roomId, req.query.limit, req.query.beforeId)));
});

/* ----------------------------- learning log -------------------------- */

function cleanDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  const [year, month, day] = value.split('-').map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return null;
  }
  return value;
}

app.get('/api/activity', requireAuth, async (req, res) => {
  res.json({ entries: await store.listActivities(req.user.id) });
});

app.get('/api/activity/summary', requireAuth, async (req, res) => {
  const range = ['week', 'month', 'all'].includes(String(req.query.range))
    ? String(req.query.range)
    : 'week';
  res.json(await store.getActivitySummary(req.user.id, range, new Date(), req.user.timezone));
});

app.post('/api/activity', requireAuth, async (req, res) => {
  const kind = store.ACTIVITY_KINDS.includes(req.body?.kind) ? req.body.kind : 'other';
  const name = cleanText(req.body?.name, 40);
  const topic = cleanText(req.body?.topic, 120);
  const minutes = Number(req.body?.minutes);

  if (!name) return res.status(400).json({ error: 'Please enter the tool or website name.' });
  if (!topic) return res.status(400).json({ error: 'Please say what you learned.' });
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 12 * 60) {
    return res.status(400).json({ error: 'Enter a time between 1 minute and 12 hours.' });
  }

  const today = store.dayKey(new Date(), req.user.timezone);
  let day = today;
  if (req.body?.day != null && req.body.day !== '') {
    const parsed = cleanDay(req.body.day);
    if (!parsed) return res.status(400).json({ error: 'Please pick a valid day.' });
    if (parsed > today) return res.status(400).json({ error: 'You cannot log time for a future day.' });
    const oldest = store.shiftDayKey ? store.shiftDayKey(today, -366) : null;
    if (oldest && parsed < oldest) {
      return res.status(400).json({ error: 'You can log time up to one year back.' });
    }
    day = parsed;
  }
  // The 24-hour cap spans every source, focus sessions included.
  const dayTotal = await store.activitySecondsOnDay(req.user.id, day) + await store.focusSecondsOnDay(req.user.id, day);
  if (dayTotal + minutes * 60 > 24 * 60 * 60) {
    return res.status(400).json({ error: 'That would put more than 24 hours on one day.' });
  }

  const entry = await store.createActivity(req.user.id, {
    kind,
    name,
    topic,
    seconds: minutes * 60,
    day,
    source: 'manual',
  });
  return res.status(201).json({ entry });
});

const IMMUTABLE_TIME_FIELDS = [
  'minutes',
  'seconds',
  'day',
  'source',
  'startedAt',
  'endedAt',
  'startTime',
  'endTime',
];

// Users can edit the tool, website, type, and topic. The recorded time and day stay fixed.
app.patch('/api/activity/:id', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(404).json({ error: 'Entry not found.' });

  for (const field of IMMUTABLE_TIME_FIELDS) {
    if (req.body?.[field] !== undefined) {
      return res
        .status(400)
        .json({ error: 'Recorded time cannot be changed. Delete the entry and add it again.' });
    }
  }

  const kind = store.ACTIVITY_KINDS.includes(req.body?.kind) ? req.body.kind : 'other';
  const name = cleanText(req.body?.name, 40);
  const topic = cleanText(req.body?.topic, 120);

  if (!name) return res.status(400).json({ error: 'Please enter the tool or website name.' });
  if (!topic) return res.status(400).json({ error: 'Please say what you learned.' });

  const entry = await store.updateActivity(req.user.id, id, { kind, name, topic });
  if (!entry) return res.status(404).json({ error: 'Entry not found.' });
  return res.json({ entry });
});

app.delete('/api/activity/auto', requireAuth, async (req, res) => {
  const removed = await store.clearAutoActivities(req.user.id);
  return res.json({ ok: true, removed });
});

app.delete('/api/activity/:id', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const removed = Number.isInteger(id) ? await store.removeActivity(req.user.id, id) : false;
  if (!removed) return res.status(404).json({ error: 'Entry not found.' });
  return res.json({ ok: true });
});

/* ----------------------- public share and tracker -------------------- */

app.get('/api/share', requireAuth, async (req, res) => {
  res.json(await store.getShareInfo(req.user.id));
});

app.post('/api/share', requireAuth, async (req, res) => {
  if (!(await requireReauth(req, res))) return;
  // A tracker token is only created once the user has allowed auto-tracking.
  // The plain-text token is returned only when it is created here.
  const token = await store.ensureShareToken(req.user.id);
  const trackerToken =
    req.user.autoTracking === true ? await store.ensureTrackerToken(req.user.id) : null;
  const info = await store.getShareInfo(req.user.id);
  return res.json({
    shareToken: token,
    shareEnabled: info.shareEnabled,
    shareExpiresAt: info.shareExpiresAt,
    trackerToken,
    trackerTokenSet: info.trackerTokenSet,
  });
});

app.delete('/api/share', requireAuth, async (req, res) => {
  await store.disableShare(req.user.id);
  return res.json({ ok: true });
});

app.post('/api/tracker/token', requireAuth, async (req, res) => {
  if (tooMany(res, `tracker-token:${req.user.id}`, limiters.trackerToken, 'Too many token changes. Please wait and try again.')) return;
  if (req.body?.revoke === true) {
    await store.revokeTrackerToken(req.user.id);
    return res.json({ trackerToken: null, trackerTokenSet: false });
  }
  if (!(await requireReauth(req, res))) return;
  if (req.user.autoTracking !== true) {
    return res.status(403).json({
      error: 'Allow auto-tracking first. You can turn it on from the Learning page or profile settings.',
    });
  }
  return res.json({ trackerToken: await store.rotateTrackerToken(req.user.id), trackerTokenSet: true });
});

app.delete('/api/tracker/token', requireAuth, async (req, res) => {
  await store.revokeTrackerToken(req.user.id);
  return res.json({ ok: true, trackerTokenSet: false });
});

function cleanTrackerKey(value) {
  if (typeof value !== 'string') return '';
  const key = value.trim();
  return /^[A-Za-z0-9_.:-]{8,80}$/.test(key) ? key : '';
}

app.post('/api/tracker/activity', async (req, res) => {
  const header = String(req.headers.authorization || '');
  const token = header.startsWith('Bearer ')
    ? header.slice(7).trim()
    : typeof req.body?.token === 'string'
      ? req.body.token
      : '';
  const user = await store.getUserByTrackerToken(token);
  if (!user) return res.status(401).json({ error: 'Tracker token is not correct.' });
  if (store.isSuspended(user)) return res.status(403).json({ error: 'This account is suspended.' });
  if (tooMany(res, `tracker:${user.id}`, limiters.tracker, 'Too many tracker updates. Please wait a minute.')) return;

  const entries = Array.isArray(req.body?.entries) ? req.body.entries.slice(0, 100) : [];
  if (entries.length === 0) return res.json({ saved: 0, skipped: 0 });

  // Consent gate: nothing is recorded until the user allows auto-tracking.
  // A 200 with saved: 0 keeps the helpers from retrying data that was
  // intentionally dropped.
  if (user.auto_tracking !== 1) {
    return res.json({ saved: 0, skipped: entries.length, autoTracking: false });
  }

  const nowMs = Date.now();
  const earliestMs = nowMs - 24 * 60 * 60 * 1000;
  const userTz = normalizeTimeZone(user.timezone) || DEFAULT_TIMEZONE;
  let saved = 0;
  let skipped = 0;
  let requestSeconds = 0;

  for (const item of entries) {
    // Browser helper format: { site, topic }. PC tracker format: { kind, name, topic }.
    const usesSite = typeof item?.site === 'string' && item.site.length > 0;
    let name;
    let kind;
    let source;
    if (usesSite) {
      name = cleanText(item.site, 80).replace(/^www\./i, '').toLowerCase();
      if (!name || !/^[a-z0-9.-]+$/.test(name)) {
        skipped += 1;
        continue;
      }
      kind = 'website';
      source = 'extension';
    } else {
      name = cleanText(item?.name, 40);
      if (!name) {
        skipped += 1;
        continue;
      }
      kind = store.ACTIVITY_KINDS.includes(item?.kind) ? item.kind : 'tool';
      source = item?.source === 'extension' ? 'extension' : 'pc';
    }

    let rawSeconds = Math.round(Number(item?.seconds));
    if (!Number.isFinite(rawSeconds) || rawSeconds < 5 || rawSeconds > 6 * 60 * 60) {
      skipped += 1;
      continue;
    }

    // Work out the time window. Only accept starts from the last 24 hours.
    let startMs = nowMs - rawSeconds * 1000;
    let endMs = nowMs;
    if (item?.startedAt) {
      const parsed = new Date(item.startedAt).getTime();
      if (Number.isFinite(parsed) && parsed <= nowMs + 60_000 && parsed >= earliestMs) {
        startMs = parsed;
        endMs = parsed + rawSeconds * 1000;
      }
    }

    const idKey = cleanTrackerKey(item?.id ?? item?.idempotencyKey);
    if (idKey && await store.trackerIdExists(user.id, idKey)) {
      skipped += 1;
      continue;
    }

    if (source === 'extension') {
      // Browser-extension time has priority. Remove overlapping PC-tracker browser time.
      await store.trimPcTrackerOverlap(user.id, startMs, endMs);
      // Whatever still overlaps is already-counted extension time (retry or
      // duplicate report without a usable id) — do not credit it twice.
      const overlap = await store.trackerOverlapSeconds(user.id, startMs, endMs);
      if (overlap > 0) {
        rawSeconds -= overlap;
        if (rawSeconds < 5) {
          skipped += 1;
          continue;
        }
        startMs = endMs - rawSeconds * 1000;
      }
    } else {
      // PC tracker: drop time that was already counted (retries, double reports, extension time).
      const overlap = await store.trackerOverlapSeconds(user.id, startMs, endMs);
      if (overlap > 0) {
        rawSeconds -= overlap;
        if (rawSeconds < 5) {
          skipped += 1;
          continue;
        }
        startMs = endMs - rawSeconds * 1000;
      }
    }

    if (requestSeconds + rawSeconds > 24 * 60 * 60) {
      skipped += 1;
      continue;
    }

    // A day cannot be credited past 24 hours across focus + learning log.
    const entryDay = store.dayKey(new Date(startMs), userTz);
    const dayCredited =
      await store.activitySecondsOnDay(user.id, entryDay) + await store.focusSecondsOnDay(user.id, entryDay);
    if (dayCredited + rawSeconds > 24 * 60 * 60) {
      rawSeconds = 24 * 60 * 60 - dayCredited;
      if (rawSeconds < 5) {
        skipped += 1;
        continue;
      }
      startMs = endMs - rawSeconds * 1000;
    }

    const entry = await store.createActivity(user.id, {
      kind,
      name,
      topic: cleanText(item?.topic ?? item?.title, 120) || name,
      seconds: rawSeconds,
      day: store.dayKey(new Date(startMs), userTz),
      source: 'tracker',
    });
    await store.recordTrackerEvent({
      userId: user.id,
      activityId: entry.id,
      source,
      name,
      startedAt: startMs,
      endedAt: startMs + rawSeconds * 1000,
      seconds: rawSeconds,
      idKey,
    });
    requestSeconds += rawSeconds;
    saved += 1;
  }
  return res.json({ saved, skipped });
});

/* ----------------------------- voice config -------------------------- */

app.get('/api/voice/config', requireAuth, (req, res) => {
  const resolved = resolveVoiceConfig();
  res.json({
    iceServers: voiceIceServers(req.user, resolved),
    turnConfigured: resolved.turnConfigured,
    warnings: resolved.warnings,
  });
});

app.get('/api/voice/diagnostics', requireAuth, (req, res) => {
  const resolved = resolveVoiceConfig();
  res.json({
    turnConfigured: resolved.turnConfigured,
    stunCount: resolved.stunUrls.length,
    turnUrlCount: resolved.turnUrls.length,
    warnings: resolved.warnings,
  });
});

app.get('/api/public/share/:token', (req, res, next) => {
  if (tooMany(res, `share:${req.ip || 'unknown'}`, limiters.publicShare, 'Too many requests. Please wait a moment.')) return;
  return next();
}, async (req, res) => {
  const token = String(req.params.token);
  const data = await store.getPublicShare(token);
  if (!data) return res.status(404).json({ error: 'This stats link is not active.' });
  // Uploaded photos are referenced, not embedded; the token-scoped route
  // below serves the image to whoever holds this share link.
  if (typeof data.profile.avatar === 'string' && data.profile.avatar.startsWith('data:image/')) {
    data.profile.avatar = `/api/public/share/${encodeURIComponent(token)}/avatar?v=${sha256(data.profile.avatar).slice(0, 12)}`;
  }
  return res.json(data);
});

app.get('/api/public/share/:token/avatar', async (req, res) => {
  if (tooMany(res, `share:${req.ip || 'unknown'}`, limiters.publicShare, 'Too many requests. Please wait a moment.')) return;
  const avatar = await store.getPublicShareAvatar(String(req.params.token));
  const match =
    typeof avatar === 'string'
      ? /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(avatar)
      : null;
  if (!match) return res.status(404).json({ error: 'Not found.' });
  const etag = `"${sha256(avatar).slice(0, 32)}"`;
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
  if (req.headers['if-none-match'] === etag) return res.status(304).end();
  res.setHeader('Content-Type', match[1]);
  return res.send(Buffer.from(match[2], 'base64'));
});

/* ------------------------- health and readiness ---------------------- */

app.get('/api/health', async (req, res) => {
  let dbOk = true;
  try {
    await store.pingDatabase();
  } catch {
    dbOk = false;
  }
  res.status(dbOk ? 200 : 503).json({
    ok: dbOk,
    service: 'wthme',
    time: new Date().toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
  });
});

app.get('/api/ready', async (req, res) => {
  let dbOk = true;
  try {
    await store.pingDatabase();
  } catch {
    dbOk = false;
  }
  let storageOk = true;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.accessSync(DATA_DIR, fs.constants.W_OK);
  } catch {
    storageOk = false;
  }
  const ok = dbOk && storageOk;
  const voice = resolveVoiceConfig();
  res.status(ok ? 200 : 503).json({
    ok,
    service: 'wthme',
    time: new Date().toISOString(),
    checks: {
      database: dbOk ? 'ok' : 'failed',
      storage: storageOk ? 'ok' : 'failed',
      mail: mailer.mode,
      turnConfigured: voice.turnConfigured,
    },
  });
});

// Dev-only mail outbox for local testing. It returns live reset/verify
// tokens, so it stays off (404) unless DEV_MAIL_OUTBOX=1 is set explicitly
// in a local development/test environment — never in production or staging.
app.get('/api/dev/mail', (req, res) => {
  if (!DEV_MAIL_OUTBOX_ENABLED || !mailer.isDev) return res.status(404).json({ error: 'Not found.' });
  return res.json({ messages: mailer.getDevOutbox() });
});


app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Not found.' });
});

/* --------------------------- realtime layer -------------------------- */

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

/** roomId -> Map<userId, client> (people currently inside a study room) */
const roomPresence = new Map();
/** callKey -> Map<userId, client> (room calls or one private call) */
const callPresence = new Map();
/** userId -> client (one live tab per person) */
const clientsByUser = new Map();
const clientsByWs = new Map();
/**
 * Watches that keep running after their owner closes the tab/app.
 * userId -> { roomId, status, username, displayName, avatar, expiresAt }
 * Held in memory: survives tab/app close, not a server restart.
 */
const detachedStatusByUser = new Map();

function detachedExpiry(status) {
  if (status.kind === 'tracking' && status.startedAt) return status.startedAt + 12 * 60 * 60 * 1000;
  if (status.endsAt) return status.endsAt + 5 * 60 * 1000;
  return Date.now() + 5 * 60 * 1000;
}

function liveDetached(userId) {
  const detached = detachedStatusByUser.get(userId);
  if (!detached) return null;
  if (Date.now() > detached.expiresAt) {
    detachedStatusByUser.delete(userId);
    return null;
  }
  return detached;
}

function send(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
}

function sendError(client, message) {
  send(client.ws, { type: 'error', message });
}

function idleStatus() {
  return { kind: 'idle', endsAt: null, startedAt: null, taskTitle: null };
}

function publicPeer(client) {
  return {
    userId: client.userId,
    username: client.username,
    displayName: client.displayName,
    avatar: avatarRef(client.userId, client.avatar),
  };
}

/**
 * Consent gate for live activity: unless the owner allowed sharing, other
 * people see a plain idle status — never the activity name or timer. The
 * owner always sees their own real status.
 */
function visibleStatus(ownerId, status, shareAllowed, viewerId) {
  if (ownerId === viewerId || shareAllowed) return status;
  return idleStatus();
}

async function publicMember(client, roomId, viewerId) {
  const membership = await store.getMembership(roomId, client.userId);
  return {
    ...publicPeer(client),
    role: membership?.role ?? 'member',
    voice: client.callKey === `room:${roomId}`,
    speaking: Boolean(client.speaking),
    status: visibleStatus(client.userId, client.status, client.shareActivity, viewerId),
  };
}

async function presenceMembers(roomId, viewerId) {
  const presence = roomPresence.get(roomId);
  const members = [];
  if (presence) {
    for (const client of presence.values()) {
      if (client.userId !== viewerId && await store.isBlockedBetween(viewerId, client.userId)) continue;
      members.push(await publicMember(client, roomId, viewerId));
    }
  }
  for (const [userId, detached] of detachedStatusByUser) {
    if (detached.roomId !== roomId || clientsByUser.has(userId)) continue;
    if (!liveDetached(userId)) continue;
    // An away entry itself reveals a running watch, so it is only listed
    // when the owner allowed sharing their activity.
    if (!detached.shareActivity && userId !== viewerId) continue;
    const membership = await store.getMembership(roomId, userId);
    if (!membership || membership.banned) continue;
    if (userId !== viewerId && await store.isBlockedBetween(viewerId, userId)) continue;
    members.push({
      userId,
      username: detached.username,
      displayName: detached.displayName,
      avatar: avatarRef(userId, detached.avatar),
      role: membership.role ?? 'member',
      voice: false,
      speaking: false,
      away: true,
      status: detached.status,
    });
  }
  return members;
}

async function buildLobbyFor(userId) {
  return Promise.all((await store.listRoomsForUser(userId)).map(async (room) => {
    // Do not leak members of a private room to someone who is not a member.
    const members =
      room.visibility === 'public' || room.isMember ? await presenceMembers(room.id, userId) : [];
    const onlineCount = roomPresence.get(room.id)?.size ?? 0;
    return { ...room, onlineCount, members };
  }));
}

function buildGroupCall() {
  // Global "Everyone" calls are disabled; calls happen inside rooms or private chats.
  return { count: 0, members: [] };
}

async function broadcastLobby() {
  for (const client of clientsByUser.values()) {
    send(client.ws, { type: 'lobby', rooms: await buildLobbyFor(client.userId) });
  }
}

function broadcastCalls() {
  const group = buildGroupCall();
  for (const client of clientsByUser.values()) send(client.ws, { type: 'calls.update', group });
}

async function broadcastPresence() {
  for (const client of clientsByUser.values()) {
    const users = (await store.getDirectoryUsersFor(client.userId)).map((user) => {
      const connected = clientsByUser.get(user.userId);
      const detached = connected ? null : liveDetached(user.userId);
      const shareAllowed = connected ? connected.shareActivity : detached?.shareActivity;
      return {
        ...user,
        avatar: avatarRef(user.userId, user.avatar),
        online: Boolean(connected),
        away: Boolean(detached) && (shareAllowed || user.userId === client.userId),
        status: visibleStatus(
          user.userId,
          connected ? connected.status : detached ? detached.status : idleStatus(),
          shareAllowed,
          client.userId,
        ),
      };
    });
    send(client.ws, { type: 'presence', users });
  }
}

async function broadcastRoomState(roomId) {
  const room = await store.getRoom(roomId);
  const presence = roomPresence.get(roomId);
  if (!room || !presence) return;
  // presenceMembers() also lists away watchers whose timer still runs here.
  // Built per viewer so activity is only shared with consent (see above).
  for (const client of presence.values()) {
    send(client.ws, {
      type: 'room.state',
      room: { ...room, members: await presenceMembers(roomId, client.userId) },
    });
  }
}

function updateConnectedProfile(user) {
  const client = clientsByUser.get(user.id);
  if (client) {
    client.username = user.username;
    client.displayName = user.displayName;
    client.avatar = user.avatar;
    if (user.shareActivity !== undefined) client.shareActivity = user.shareActivity === true;
    // Coalesce the fan-out: a burst of profile saves produces one lobby /
    // presence / room broadcast with the latest state, not one per save.
    if (client.profileBroadcastTimer) return;
    client.profileBroadcastTimer = setTimeout(async () => {
      client.profileBroadcastTimer = null;
      if (client.closed) return;
      if (client.roomId != null) await broadcastRoomState(client.roomId);
      await broadcastLobby();
      await broadcastPresence();
    }, 200);
    client.profileBroadcastTimer.unref?.();
  }
}

function leaveCall(client) {
  const key = client.callKey;
  if (key == null) return;
  client.callKey = null;
  client.speaking = false;

  const presence = callPresence.get(key);
  if (!presence) return;
  presence.delete(client.userId);

  for (const other of presence.values()) {
    send(other.ws, { type: 'voice.peer-left', userId: client.userId });
  }

  if (key.startsWith('dm:')) {
    const otherId = key
      .split(':')
      .slice(1)
      .map(Number)
      .find((id) => id !== client.userId);
    const otherClient = otherId != null ? clientsByUser.get(otherId) : null;
    if (otherClient && !presence.has(otherId)) {
      send(otherClient.ws, { type: 'call.cancelled', callKey: key, fromUserId: client.userId });
    }
  }

  if (presence.size === 0) callPresence.delete(key);
}

/**
 * Blocking someone ends any DM call or ring between the two people, on
 * both sides: each is removed from the call and told it was cancelled, so
 * neither client keeps a live mic or a ringing prompt for the other.
 */
async function endDmCallBetween(userId, otherId) {
  const key = `dm:${Math.min(userId, otherId)}:${Math.max(userId, otherId)}`;
  const mine = clientsByUser.get(userId);
  const theirs = clientsByUser.get(otherId);
  const wasInCall = mine?.callKey === key || theirs?.callKey === key;
  if (!wasInCall) return;
  if (mine?.callKey === key) leaveCall(mine);
  if (theirs?.callKey === key) leaveCall(theirs);
  if (mine) send(mine.ws, { type: 'call.cancelled', callKey: key, fromUserId: otherId });
  if (theirs) send(theirs.ws, { type: 'call.cancelled', callKey: key, fromUserId: userId });
  await afterCallChange(mine ?? theirs);
}

/**
 * Blocking someone you share a room call with severs that pair at once:
 * each client is told the other left the call, so their peer connection
 * closes, while both stay in the call with everyone else.
 */
function severRoomVoiceBetween(userId, otherId) {
  const mine = clientsByUser.get(userId);
  const theirs = clientsByUser.get(otherId);
  if (!mine || !theirs || mine.callKey == null || mine.callKey !== theirs.callKey) return;
  if (!mine.callKey.startsWith('room:')) return;
  send(mine.ws, { type: 'voice.peer-left', userId: otherId });
  send(theirs.ws, { type: 'voice.peer-left', userId });
}

async function afterCallChange(client) {
  if (client.roomId != null) await broadcastRoomState(client.roomId);
  await broadcastLobby();
  broadcastCalls();
}

async function closeTimerSegment(roomId, userId) {
  const timer = await store.getRoomTimer(roomId);
  if (timer?.runId && timer.phase === 'focus' && timer.status === 'running') {
    await store.closeTimerParticipant(timer.runId, userId, timerElapsedMs(timer, Date.now()));
  }
}

async function removeFromRoom(client) {
  const roomId = client.roomId;
  if (roomId == null) return;
  await closeTimerSegment(roomId, client.userId);
  if (client.callKey === `room:${roomId}`) leaveCall(client);
  client.roomId = null;

  const presence = roomPresence.get(roomId);
  if (!presence) return;
  presence.delete(client.userId);
  if (presence.size === 0) roomPresence.delete(roomId);
  else await broadcastRoomState(roomId);
}

async function cleanupClient(client) {
  if (client.closed) return;
  client.closed = true;
  if (client.statusBroadcastTimer) {
    clearTimeout(client.statusBroadcastTimer);
    client.statusBroadcastTimer = null;
  }
  if (client.profileBroadcastTimer) {
    clearTimeout(client.profileBroadcastTimer);
    client.profileBroadcastTimer = null;
  }
  // Keep a running watch visible to the room after the tab/app closes.
  // Skipped when a newer tab replaced this connection (it re-sends status).
  const replaced = clientsByUser.get(client.userId) !== client;
  if (!replaced && client.status && client.status.kind !== 'idle') {
    detachedStatusByUser.set(client.userId, {
      roomId: client.roomId,
      status: client.status,
      shareActivity: Boolean(client.shareActivity),
      username: client.username,
      displayName: client.displayName,
      avatar: client.avatar,
      expiresAt: detachedExpiry(client.status),
    });
  }
  const detachedRoomId = client.roomId;
  // Unregister before broadcasting, or presenceMembers() still sees this
  // user as connected and skips their detached "away" entry.
  if (clientsByUser.get(client.userId) === client) clientsByUser.delete(client.userId);
  clientsByWs.delete(client.ws);
  await removeFromRoom(client);
  if (detachedRoomId != null) await broadcastRoomState(detachedRoomId);
  if (client.callKey != null) leaveCall(client);
  await broadcastLobby();
  broadcastCalls();
  await broadcastPresence();
}

async function forwardSignal(client, msg, target) {
  if (
    !target ||
    target.userId === client.userId ||
    client.callKey == null ||
    client.callKey !== target.callKey ||
    await store.isBlockedBetween(client.userId, target.userId)
  ) {
    return;
  }
  const from = publicPeer(client);
  if (msg.type === 'rtc.ice') {
    if (msg.candidate != null) send(target.ws, { type: 'rtc.ice', from, candidate: msg.candidate });
    return;
  }
  if (msg.sdp && typeof msg.sdp === 'object') {
    send(target.ws, { type: msg.type, from, sdp: msg.sdp });
  }
}

/* --------------------------- shared room timer ----------------------- */

const TIMER_MAX_SECONDS = 4 * 60 * 60;

function clampTimerSeconds(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(TIMER_MAX_SECONDS, Math.max(60, Math.round(number)));
}

function phaseDuration(timer, phase) {
  if (phase === 'short_break') return clampTimerSeconds(timer.shortBreakSeconds, 300);
  if (phase === 'long_break') return clampTimerSeconds(timer.longBreakSeconds, 900);
  return clampTimerSeconds(timer.focusSeconds, 1500);
}

function nextPhaseInfo(timer, completedPhase, round) {
  if (completedPhase === 'focus') {
    const nextRound = round + 1;
    const every = Math.min(10, Math.max(1, Number(timer.longBreakEvery) || 4));
    const phase = nextRound % every === 0 ? 'long_break' : 'short_break';
    return { phase, round: nextRound };
  }
  return { phase: 'focus', round };
}

/**
 * Completes the current running/paused phase. Focus time is logged for every
 * player who was in the room during this run, with an idempotency key so
 * reconnects, duplicates, and restarts cannot log the same round twice.
 */
function timerElapsedMs(timer, nowMs) {
  const raw =
    timer.status === 'running'
      ? timer.elapsedMs + Math.max(0, nowMs - (timer.startedAt ?? nowMs))
      : timer.elapsedMs;
  // Never credit past the scheduled end: server downtime after the round
  // should have finished is not focus time.
  return Math.min(raw, timer.durationSeconds * 1000);
}

async function finalizeRoomTimer(roomId, { log = true, nowMs = Date.now() } = {}) {
  const timer = await store.getRoomTimer(roomId);
  if (!timer) return null;
  if (timer.status !== 'running' && timer.status !== 'paused') return null;
  const elapsedMs = timerElapsedMs(timer, nowMs);
  const scheduledEndMs =
    timer.status === 'running' && timer.startedAt != null
      ? timer.startedAt + (timer.durationSeconds * 1000 - timer.elapsedMs)
      : nowMs;
  const endedAtMs = Math.min(nowMs, scheduledEndMs);

  const wasFocus = timer.phase === 'focus';
  let logged = 0;
  if (log && wasFocus && timer.runId) {
    for (const participant of await store.listTimerParticipants(timer.runId)) {
      // Credit only the time this person was actually present in the round:
      // accumulated closed segments plus any still-open segment, capped at
      // the round's elapsed (itself capped at the scheduled duration).
      const openSegmentMs =
        participant.segmentStartedElapsedMs == null
          ? 0
          : Math.max(0, elapsedMs - participant.segmentStartedElapsedMs);
      const presentMs = Math.min(participant.presentMs + openSegmentMs, elapsedMs);
      const seconds = Math.floor(presentMs / 1000);
      if (seconds < 60) continue;
      if (!await store.getUserById(participant.userId)) continue;
      const result = await store.logFocusSession(participant.userId, null, seconds, new Date(endedAtMs), {
        idemKey: `room:${roomId}:${timer.runId}:${participant.userId}`,
        roomId,
      });
      if (result.inserted) logged += 1;
    }
  }

  const next = nextPhaseInfo(timer, timer.phase, timer.round);
  const nextDuration = phaseDuration(timer, next.phase);
  await store.updateRoomTimer(roomId, {
    status: 'idle',
    phase: next.phase,
    round: next.round,
    durationSeconds: nextDuration,
    elapsedMs: 0,
    startedAt: null,
    runId: null,
  });
  return { completedPhase: timer.phase, nextPhase: next.phase, logged, wasFocus };
}

async function advanceRoomTimerIfDue(roomId, nowMs = Date.now()) {
  const timer = await store.getRoomTimer(roomId);
  if (!timer || timer.status !== 'running') return false;
  const elapsedMs = timer.elapsedMs + Math.max(0, nowMs - (timer.startedAt ?? nowMs));
  if (elapsedMs < timer.durationSeconds * 1000) return false;
  await finalizeRoomTimer(roomId, { log: true, nowMs });
  await broadcastRoomState(roomId);
  await broadcastLobby();
  return true;
}

async function advanceAllDueTimers() {
  for (const roomId of await store.listRoomsWithRunningTimers()) {
    try {
      await advanceRoomTimerIfDue(roomId);
    } catch (error) {
      logger.error('room_timer.advance_failed', { roomId }, error);
    }
  }
}

async function handleRoomTimer(client, msg) {
  const roomId = Number(msg.roomId ?? client.roomId);
  if (!Number.isInteger(roomId) || roomId < 1) return sendError(client, 'Room not found.');
  if (client.roomId !== roomId) {
    return sendError(client, 'Join the room before using its shared timer.');
  }
  const membership = await store.getMembership(roomId, client.userId);
  if (!membership || membership.banned) {
    return sendError(client, 'You are not a member of this room.');
  }
  const room = await store.getRoom(roomId);
  if (!['owner', 'moderator'].includes(membership.role) && room?.ownerId != null) {
    return sendError(client, 'Only the room owner or a moderator can control the shared timer.');
  }

  await advanceRoomTimerIfDue(roomId);
  let timer = await store.getRoomTimer(roomId);
  if (!timer) return sendError(client, 'Room not found.');
  const action = String(msg.action || '');
  const now = Date.now();

  if (action === 'config') {
    const fields = {};
    const durations = msg.durations && typeof msg.durations === 'object' ? msg.durations : {};
    if (durations.focusSeconds !== undefined) fields.focusSeconds = clampTimerSeconds(durations.focusSeconds, timer.focusSeconds);
    if (durations.shortBreakSeconds !== undefined) fields.shortBreakSeconds = clampTimerSeconds(durations.shortBreakSeconds, timer.shortBreakSeconds);
    if (durations.longBreakSeconds !== undefined) fields.longBreakSeconds = clampTimerSeconds(durations.longBreakSeconds, timer.longBreakSeconds);
    if (durations.longBreakEvery !== undefined) {
      const every = Number(durations.longBreakEvery);
      fields.longBreakEvery = Number.isFinite(every) ? Math.min(10, Math.max(1, Math.round(every))) : timer.longBreakEvery;
    }
    if (Object.keys(fields).length > 0) {
      if (timer.status === 'running') {
        return sendError(client, 'Pause the shared timer before changing its lengths.');
      }
      const merged = { ...timer, ...fields };
      fields.durationSeconds = phaseDuration(merged, merged.phase);
      if (timer.status === 'idle') fields.elapsedMs = 0;
      await store.updateRoomTimer(roomId, fields);
    }
    await broadcastRoomState(roomId);
    await broadcastLobby();
    return;
  }

  if (action === 'start') {
    if (timer.status === 'running') return sendError(client, 'The shared timer is already running.');
    if (timer.status === 'paused') return sendError(client, 'Resume or reset the paused timer.');
    const runId = crypto.randomUUID();
    const startedAt = now;
    await store.updateRoomTimer(roomId, {
      status: 'running',
      phase: timer.phase,
      durationSeconds: phaseDuration(timer, timer.phase),
      elapsedMs: 0,
      startedAt,
      runId,
    });
    const presence = roomPresence.get(roomId);
    const participants = new Set([client.userId]);
    if (presence) for (const memberClient of presence.values()) participants.add(memberClient.userId);
    for (const userId of participants) await store.addTimerParticipant(runId, roomId, userId, 0);
    await broadcastRoomState(roomId);
    await broadcastLobby();
    return;
  }

  if (action === 'pause') {
    if (timer.status !== 'running') return sendError(client, 'The shared timer is not running.');
    const elapsedMs = timerElapsedMs(timer, now);
    if (timer.runId) await store.closeAllTimerParticipants(timer.runId, elapsedMs);
    await store.updateRoomTimer(roomId, { status: 'paused', elapsedMs, startedAt: null });
    await broadcastRoomState(roomId);
    await broadcastLobby();
    return;
  }

  if (action === 'resume') {
    if (timer.status !== 'paused') return sendError(client, 'The shared timer is not paused.');
    await store.updateRoomTimer(roomId, { status: 'running', startedAt: now });
    if (timer.runId && timer.phase === 'focus') {
      const presence = roomPresence.get(roomId);
      const present = new Set([client.userId]);
      if (presence) for (const memberClient of presence.values()) present.add(memberClient.userId);
      for (const userId of present) await store.addTimerParticipant(timer.runId, roomId, userId, timer.elapsedMs);
    }
    await broadcastRoomState(roomId);
    await broadcastLobby();
    return;
  }

  if (action === 'reset') {
    if (timer.status === 'running') {
      // A reset cancels the round without logging time.
      const round = timer.phase === 'focus' ? timer.round : timer.round;
      await store.updateRoomTimer(roomId, {
        status: 'idle',
        round,
        durationSeconds: phaseDuration(timer, timer.phase),
        elapsedMs: 0,
        startedAt: null,
        runId: null,
      });
    } else {
      await store.updateRoomTimer(roomId, {
        status: 'idle',
        durationSeconds: phaseDuration(timer, timer.phase),
        elapsedMs: 0,
        startedAt: null,
        runId: null,
      });
    }
    await broadcastRoomState(roomId);
    await broadcastLobby();
    return;
  }

  if (action === 'skip') {
    if (timer.status === 'idle') return sendError(client, 'Start the shared timer before skipping a phase.');
    await finalizeRoomTimer(roomId, { log: false, nowMs: now });
    await broadcastRoomState(roomId);
    await broadcastLobby();
    return;
  }

  if (action === 'finish') {
    if (timer.status === 'idle') return sendError(client, 'The shared timer is not running.');
    await finalizeRoomTimer(roomId, { log: true, nowMs: now });
    await broadcastRoomState(roomId);
    await broadcastLobby();
    return;
  }

  return sendError(client, 'Unknown timer action.');
}

/* ------------------------- websocket messages ------------------------ */

// Presence fan-out is the expensive part of a status change (room state +
// directory presence to every connected client), so broadcasts are
// coalesced to at most one per second per user. The latest status always
// wins and is delivered when the window opens; a flood of status.update
// messages can no longer multiply into a flood of presence payloads.
const STATUS_BROADCAST_MIN_MS = 1000;

async function broadcastStatus(client) {
  client.lastStatusBroadcastAt = Date.now();
  if (client.roomId != null) await broadcastRoomState(client.roomId);
  await broadcastPresence();
}

async function scheduleStatusBroadcast(client) {
  const now = Date.now();
  const last = client.lastStatusBroadcastAt || 0;
  if (now - last >= STATUS_BROADCAST_MIN_MS) {
    await broadcastStatus(client);
    return;
  }
  if (client.statusBroadcastTimer) return;
  client.statusBroadcastTimer = setTimeout(async () => {
    client.statusBroadcastTimer = null;
    if (!client.closed) await broadcastStatus(client);
  }, STATUS_BROADCAST_MIN_MS - (now - last));
  client.statusBroadcastTimer.unref?.();
}

async function handleMessage(client, raw) {
  let msg;
  try {
    msg = JSON.parse(String(raw));
  } catch {
    return;
  }
  if (!msg || typeof msg !== 'object') return;

  switch (msg.type) {
    case 'room.join': {
      const roomId = Number(msg.roomId);
      if (!Number.isInteger(roomId) || roomId < 1) return sendError(client, 'Room not found.');
      const room = await store.getRoom(roomId);
      if (!room) return sendError(client, 'Room not found. It may have been removed.');
      const membership = await store.getMembership(roomId, client.userId);
      if (!membership || membership.banned) {
        return sendError(
          client,
          room.visibility === 'public'
            ? 'Join the room before entering.'
            : 'Room not found. It may not exist, or you are not a member.',
        );
      }
      await advanceRoomTimerIfDue(roomId);
      if (client.roomId === roomId) {
        await broadcastRoomState(roomId);
        return;
      }
      if (client.roomId != null) await removeFromRoom(client);
      client.roomId = roomId;
      let presence = roomPresence.get(roomId);
      if (!presence) {
        presence = new Map();
        roomPresence.set(roomId, presence);
      }
      presence.set(client.userId, client);
      const timer = await store.getRoomTimer(roomId);
      if (timer?.status === 'running' && timer.phase === 'focus' && timer.runId) {
        await store.addTimerParticipant(timer.runId, roomId, client.userId, timerElapsedMs(timer, Date.now()));
      }
      await broadcastRoomState(roomId);
      await broadcastLobby();
      broadcastCalls();
      return;
    }

    case 'room.leave': {
      if (client.roomId == null) return;
      await removeFromRoom(client);
      await broadcastLobby();
      broadcastCalls();
      return;
    }

    case 'room.timer': {
      await handleRoomTimer(client, msg);
      return;
    }

    case 'voice.join': {
      let key;
      if (msg.scope === 'room') {
        const roomId = Number(msg.roomId ?? client.roomId);
        if (client.roomId == null || roomId !== client.roomId) {
          return sendError(client, 'Join the room before starting its call.');
        }
        const membership = await store.getMembership(roomId, client.userId);
        if (!membership || membership.banned) {
          return sendError(client, 'Join the room before starting its call.');
        }
        key = `room:${client.roomId}`;
      } else if (msg.scope === 'group') {
        return sendError(client, 'Group calls now happen inside rooms. Join a room to call together.');
      } else if (msg.scope === 'dm') {
        const targetId = Number(msg.toUserId);
        if (!Number.isInteger(targetId) || targetId === client.userId) {
          return sendError(client, 'Choose a friend to call.');
        }
        if (!await store.getUserById(targetId)) {
          return sendError(client, 'That person no longer has an account.');
        }
        if (await store.isBlockedBetween(client.userId, targetId)) {
          return sendError(client, 'You cannot call this person.');
        }
        if (!clientsByUser.has(targetId)) {
          return sendError(client, 'That friend is offline right now.');
        }
        key = `dm:${Math.min(client.userId, targetId)}:${Math.max(client.userId, targetId)}`;
      } else {
        return;
      }

      if (client.callKey === key) return;
      if (client.callKey != null) leaveCall(client);

      let presence = callPresence.get(key);
      if (!presence) {
        presence = new Map();
        callPresence.set(key, presence);
      }
      // Blocked pairs never see, hear, or signal each other in a room
      // call; each still talks to everyone else in the room.
      const existingPeers = [];
      for (const other of presence.values()) {
        if (!await store.isBlockedBetween(client.userId, other.userId)) {
          existingPeers.push(publicPeer(other));
        }
      }
      presence.set(client.userId, client);
      client.callKey = key;

      send(client.ws, { type: 'voice.joined', peers: existingPeers, key });
      for (const other of presence.values()) {
        if (other.userId !== client.userId && !await store.isBlockedBetween(client.userId, other.userId)) {
          send(other.ws, { type: 'voice.peer-joined', peer: publicPeer(client) });
        }
      }

      if (key.startsWith('dm:')) {
        const otherId = key
          .split(':')
          .slice(1)
          .map(Number)
          .find((id) => id !== client.userId);
        const otherClient = otherId != null ? clientsByUser.get(otherId) : null;
        if (otherClient && otherClient.callKey !== key) {
          send(otherClient.ws, { type: 'call.incoming', callKey: key, from: publicPeer(client) });
        }
      }

      await afterCallChange(client);
      return;
    }

    case 'voice.leave': {
      if (client.callKey == null) return;
      leaveCall(client);
      await afterCallChange(client);
      return;
    }

    case 'voice.speaking': {
      if (client.callKey == null) return;
      const speaking = Boolean(msg.speaking);
      if (client.speaking === speaking) return;
      client.speaking = speaking;
      const presence = callPresence.get(client.callKey);
      if (presence) {
        for (const other of presence.values()) {
          if (other.userId !== client.userId && !await store.isBlockedBetween(client.userId, other.userId)) {
            send(other.ws, { type: 'voice.speaking', userId: client.userId, speaking });
          }
        }
      }
      if (client.roomId != null) await broadcastRoomState(client.roomId);
      return;
    }

    case 'call.decline': {
      if (!limiters.callDecline.check(`decline:${client.userId}`)) return;
      const caller = clientsByUser.get(Number(msg.fromUserId));
      if (caller && !await store.isBlockedBetween(client.userId, caller.userId)) {
        send(caller.ws, {
          type: 'call.declined',
          byUserId: client.userId,
          byName: client.displayName,
        });
      }
      return;
    }

    case 'rtc.offer':
    case 'rtc.answer':
    case 'rtc.ice': {
      await forwardSignal(client, msg, clientsByUser.get(Number(msg.to)));
      return;
    }

    case 'status.update': {
      const kind = ['idle', 'focus', 'break', 'tracking'].includes(msg.kind) ? msg.kind : 'idle';
      const nowMs = Date.now();
      const endsAt =
        (kind === 'focus' || kind === 'break') && typeof msg.endsAt === 'number' && Number.isFinite(msg.endsAt)
          ? Math.min(Math.max(msg.endsAt, nowMs), nowMs + 12 * 60 * 60 * 1000)
          : null;
      const startedAt =
        kind === 'tracking' && typeof msg.startedAt === 'number' && Number.isFinite(msg.startedAt)
          ? Math.min(Math.max(msg.startedAt, nowMs - 24 * 60 * 60 * 1000), nowMs)
          : null;
      const taskTitle = typeof msg.taskTitle === 'string' ? cleanText(msg.taskTitle, 80) || null : null;
      const nextStatus = { kind, endsAt, startedAt, taskTitle };
      const previous = client.status;
      client.status = nextStatus;
      detachedStatusByUser.delete(client.userId);
      if (
        previous &&
        previous.kind === nextStatus.kind &&
        previous.endsAt === nextStatus.endsAt &&
        previous.startedAt === nextStatus.startedAt &&
        previous.taskTitle === nextStatus.taskTitle
      ) {
        return;
      }
      await scheduleStatusBroadcast(client);
      return;
    }

    case 'chat.typing': {
      const now = Date.now();
      if (client.lastTypingAt && now - client.lastTypingAt < 250) return;
      client.lastTypingAt = now;
      const typing = msg.typing !== false;
      const payload = {
        type: 'chat.typing',
        fromUserId: client.userId,
        fromName: client.displayName,
        fromAvatar: avatarRef(client.userId, client.avatar),
        roomId: msg.roomId != null ? Number(msg.roomId) : null,
        typing,
      };
      if (msg.roomId != null) {
        const roomId = Number(msg.roomId);
        if (!Number.isInteger(roomId) || roomId < 1) return;
        const membership = await store.getMembership(roomId, client.userId);
        if (!membership || membership.banned) return;
        const presence = roomPresence.get(roomId);
        if (presence) {
          for (const member of presence.values()) {
            if (member.userId === client.userId) continue;
            if (await store.isBlockedBetween(client.userId, member.userId)) continue;
            send(member.ws, payload);
          }
        }
        return;
      }
      if (msg.toUserId != null) {
        const recipientId = Number(msg.toUserId);
        if (!Number.isInteger(recipientId) || recipientId === client.userId) return;
        if (await store.isBlockedBetween(client.userId, recipientId)) return;
        const recipient = clientsByUser.get(recipientId);
        if (recipient) send(recipient.ws, payload);
      }
      return;
    }

    case 'chat.send': {
      const body = cleanMessage(msg.body, 1000);
      if (!body) return sendError(client, 'Write a message first.');

      if (msg.roomId != null) {
        const roomId = Number(msg.roomId);
        if (!Number.isInteger(roomId) || roomId < 1) return sendError(client, 'Room not found.');
        const membership = await store.getMembership(roomId, client.userId);
        if (!membership || membership.banned) {
          return sendError(client, 'Join this room to send messages.');
        }
        if (!limiters.chat.check(`chat:${client.userId}`)) {
          return sendError(client, 'You are sending messages too quickly. Please slow down.');
        }
        const message = await store.createMessage(client.userId, { roomId, body });
        const memberIds = new Set((await store.listRoomMembers(roomId)).map((member) => member.userId));
        for (const memberId of memberIds) {
          // Blocked pairs do not receive each other's room messages live;
          // history reads stay membership-based.
          if (memberId !== client.userId && await store.isBlockedBetween(client.userId, memberId)) continue;
          const target = clientsByUser.get(memberId);
          if (target) send(target.ws, { type: 'chat.message', message: { ...message, senderAvatar: avatarRef(message.senderId, message.senderAvatar) } });
        }
        return;
      }

      if (msg.toUserId != null) {
        const recipientId = Number(msg.toUserId);
        if (!Number.isInteger(recipientId) || recipientId === client.userId) {
          return sendError(client, 'Choose a friend to message.');
        }
        if (!await store.getUserById(recipientId)) {
          return sendError(client, 'That person no longer has an account.');
        }
        if (await store.isBlockedBetween(client.userId, recipientId)) {
          return sendError(client, 'You cannot message this person.');
        }
        if (!limiters.chat.check(`chat:${client.userId}`)) {
          return sendError(client, 'You are sending messages too quickly. Please slow down.');
        }
        const message = await store.createMessage(client.userId, { recipientId, body });
        send(client.ws, { type: 'chat.message', message: { ...message, senderAvatar: avatarRef(message.senderId, message.senderAvatar) } });
        const recipient = clientsByUser.get(recipientId);
        if (recipient) send(recipient.ws, { type: 'chat.message', message: { ...message, senderAvatar: avatarRef(message.senderId, message.senderAvatar) } });
        return;
      }

      return sendError(client, 'Choose a room or a friend to send a message.');
    }

    default:
      return;
  }
}

wss.on('connection', async (ws, _req, auth) => {
  const user = auth.user;
  const existing = clientsByUser.get(user.id);
  if (existing) {
    existing.closed = true;
    clientsByUser.delete(existing.userId);
    clientsByWs.delete(existing.ws);
    await removeFromRoom(existing);
    if (existing.callKey != null) leaveCall(existing);
    existing.ws.close(4000, 'Opened in another tab');
  }

  const client = {
    ws,
    sessionTokenHash: auth.tokenHash,
    sessionId: auth.sessionId,
    userId: user.id,
    username: user.username,
    displayName: user.displayName,
    avatar: user.avatar,
    roomId: null,
    callKey: null,
    speaking: false,
    shareActivity: user.shareActivity === true,
    status: idleStatus(),
    closed: false,
    windowStart: Date.now(),
    windowCount: 0,
  };

  clientsByUser.set(client.userId, client);
  clientsByWs.set(ws, client);
  ws.isAlive = true;

  ws.on('pong', () => {
    ws.isAlive = true;
  });
  ws.on('message', async (data) => {
    if (client.closed) return;
    const now = Date.now();
    if (now - client.windowStart > 10_000) {
      client.windowStart = now;
      client.windowCount = 0;
    }
    client.windowCount += 1;
    if (client.windowCount > 150) {
      sendError(client, 'Too many live messages. Slow down.');
      try {
        ws.close(1008, 'Too many messages');
      } catch {
        // Already closed.
      }
      return;
    }
    try {
      await handleMessage(client, data);
    } catch (error) {
      logger.error('realtime.message_error', { userId: client.userId }, error);
      sendError(client, 'Something went wrong in the live connection.');
    }
  });
  ws.on('close', () => {
    cleanupClient(client).catch((error) => logger.error('realtime.cleanup_error', { userId: client.userId }, error));
  });
  ws.on('error', () => {
    cleanupClient(client).catch((error) => logger.error('realtime.cleanup_error', { userId: client.userId }, error));
  });

  try {
    send(ws, { type: 'hello', rooms: await buildLobbyFor(user.id), groupCall: buildGroupCall() });
    await broadcastLobby();
    broadcastCalls();
    await broadcastPresence();
  } catch (error) {
    // A database hiccup during connect must not take the whole server down.
    logger.error('realtime.connect_error', { userId: user.id }, error);
  }
});

server.on('upgrade', async (req, socket, head) => {
  let pathname;
  try {
    pathname = new URL(req.url, 'http://localhost').pathname;
  } catch {
    socket.destroy();
    return;
  }
  if (pathname !== '/ws') {
    socket.destroy();
    return;
  }
  if (!originAllowed(req)) {
    socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }

  let auth;
  try {
    auth = await currentAuth(req);
  } catch (error) {
    logger.error('realtime.auth_error', {}, error);
    socket.destroy();
    return;
  }
  if (!auth || auth.suspended) {
    socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }

  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req, auth));
});

const heartbeat = setInterval(() => {
  heartbeatTick().catch((error) => logger.error('realtime.heartbeat_error', {}, error));
}, 30_000);
async function heartbeatTick() {
  let pruned = false;
  for (const [userId, detached] of detachedStatusByUser) {
    if (Date.now() > detached.expiresAt) {
      detachedStatusByUser.delete(userId);
      pruned = true;
      if (detached.roomId != null) await broadcastRoomState(detached.roomId);
    }
  }
  if (pruned) {
    await broadcastLobby();
    await broadcastPresence();
  }
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}

wss.on('close', () => clearInterval(heartbeat));

/* --------------------------- static frontend ------------------------- */

const distDir = path.join(__dirname, '..', 'dist');
const indexFile = path.join(distDir, 'index.html');

if (fs.existsSync(distDir)) {
  const indexHtml = fs.existsSync(indexFile) ? fs.readFileSync(indexFile, 'utf8') : '';
  app.use(express.static(distDir, {
    etag: true,
    maxAge: '1y',
    immutable: true,
    setHeaders(res, filePath) {
      if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
    },
  }));
  app.get('*splat', (req, res, next) => {
    if (
      req.method === 'GET' &&
      !req.path.startsWith('/api') &&
      req.path !== '/ws' &&
      fs.existsSync(indexFile)
    ) {
      res.set('Cache-Control', 'no-cache');
      return res.type('html').send(indexHtml);
    }
    return next();
  });
}

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = Number(err?.status) || 500;
  if (status >= 500) logger.error('server.error', { path: req.path, method: req.method }, err);
  if (req.path.startsWith('/api')) {
    const message =
      status === 413
        ? 'That file or request is too large.'
        : status === 400
          ? 'Invalid request data.'
          : 'Something went wrong on the server.';
    return res.status(status).json({ error: message });
  }
  return res.status(status).type('text').send('Something went wrong.');
});

/* ------------------------------ bootstrap ---------------------------- */

async function bootstrapAdmin() {
  const adminPassword = process.env.ADMIN_PASSWORD || '';
  const names = String(process.env.ADMIN_USERNAMES || '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  for (const username of names) {
    const existing = await store.getUserByUsername(username);
    if (!existing) continue;
    if (existing.role === 'admin') continue;
    // Never promote an account just because its username was listed: anyone
    // could register that name before the operator configures the server.
    // Promotion needs proof — the account password must match ADMIN_PASSWORD.
    if (adminPassword && existing.password_hash && await verifyPassword(adminPassword, existing.password_hash)) {
      await store.setUserRole(existing.id, 'admin');
      logger.info('admin.promoted', { username });
    } else {
      logger.warn('admin.promotion_refused', { username });
    }
  }
  const adminUsername = cleanText(process.env.ADMIN_USERNAME, 20).toLowerCase();
  if (adminUsername && adminPassword && adminPassword.length >= 8) {
    if (!/^[a-z0-9_]{3,20}$/.test(adminUsername)) {
      logger.warn('admin.bootstrap_invalid_username');
    } else {
      const existing = await store.getUserByUsername(adminUsername);
      if (!existing) {
        const created = await store.createUser({
          username: adminUsername,
          displayName: 'Administrator',
          passwordHash: await hashPassword(adminPassword),
        });
        await store.setUserRole(created.id, 'admin');
        logger.info('admin.created', { username: adminUsername });
      } else if (existing.role === 'admin') {
        // Already the bootstrap admin; nothing to do.
      } else if (existing.password_hash && await verifyPassword(adminPassword, existing.password_hash)) {
        await store.setUserRole(existing.id, 'admin');
        logger.info('admin.promoted', { username: adminUsername });
      } else {
        // The name was registered with a different password. Refuse to hand
        // it admin rights; the operator must choose another name or reset
        // that account deliberately.
        logger.warn('admin.promotion_refused', { username: adminUsername });
      }
    }
  }
}

await bootstrapAdmin();

const voiceResolved = resolveVoiceConfig();
if (!voiceResolved.turnConfigured) {
  logger.warn('voice.turn_missing', { production: IS_PRODUCTION });
}
if (IS_PRODUCTION && mailer.mode === 'none') {
  logger.warn('mail.provider_missing', { hint: 'Set MAIL_PROVIDER=resend or smtp to send verification and reset emails.' });
}

await store.cleanupExpired();
const sessionCleanup = setInterval(() => {
  store.cleanupExpired().catch((error) => logger.error('cleanup.failed', {}, error));
}, 6 * 60 * 60 * 1000);
sessionCleanup.unref?.();
const timerTick = setInterval(() => {
  advanceAllDueTimers().catch((error) => logger.error('timer.tick_failed', {}, error));
}, 2000);
timerTick.unref?.();
// Recover shared timers that finished while the server was down or restarting.
await advanceAllDueTimers();

const PID_FILE = path.join(DATA_DIR, 'server.pid');
const HEARTBEAT_FILE = path.join(DATA_DIR, 'server.heartbeat');
function writeHeartbeat() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(HEARTBEAT_FILE, String(Date.now()));
  } catch {
    // Only guards the restore script; never block the server.
  }
}
server.listen(PORT, HOST, () => {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(PID_FILE, String(process.pid));
  } catch {
    // The pid file only guards the restore script; never block startup.
  }
  // Fresh heartbeat = a live server holds this database, even if someone
  // deletes server.pid. The restore script refuses on a fresh heartbeat.
  writeHeartbeat();
  const heartbeat = setInterval(writeHeartbeat, 5000);
  heartbeat.unref?.();
  logger.info('server.started', {
    url: `http://${HOST}:${PORT}`,
    production: IS_PRODUCTION,
    trustProxy: TRUST_PROXY,
    cookieSecure: COOKIE_SECURE,
    mailMode: mailer.mode,
    turnConfigured: voiceResolved.turnConfigured,
    sentry: logger.sentryEnabled,
  });
});

function shutdown() {
  try {
    fs.rmSync(PID_FILE, { force: true });
    fs.rmSync(HEARTBEAT_FILE, { force: true });
  } catch {
    // Ignore: a stale pid file is detected by the restore script.
  }
  for (const ws of wss.clients) ws.terminate();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 3000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

export { app, server, wss, finalizeRoomTimer };
