import express from 'express';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import * as store from './db.js';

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
const ALLOWED_ORIGINS = new Set(
  String(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter(Boolean),
);
const AVATAR_PATTERN = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const OAUTH_STATE_COOKIE = 'nook_oauth_state';
const OAUTH_APP_URL = String(process.env.APP_URL || process.env.WTHME_URL || '').replace(/\/+$/, '');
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
};

const app = express();
app.disable('x-powered-by');
if (TRUST_PROXY) app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

// Basic security headers. No external CDN is used, so the policy stays tight.
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('X-Frame-Options', 'DENY');
  res.set('Referrer-Policy', 'same-origin');
  res.set('Permissions-Policy', 'camera=(), geolocation=(), microphone=(self)');
  next();
});

function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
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

// Small fixed-window rate limiter for login, sign-up, and tracker uploads.
function createRateLimiter({ windowMs, max }) {
  const buckets = new Map();
  return {
    check(key) {
      const now = Date.now();
      const current = buckets.get(key);
      if (!current || current.resetAt <= now) {
        if (buckets.size > 10_000) {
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

const loginLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 20 });
const registerLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 30 });
const trackerLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 180 });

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

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

function verifyPassword(password, stored) {
  const [saltHex, hashHex] = String(stored).split(':');
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function publicUser(row) {
  return {
    id: Number(row.id),
    username: row.username,
    displayName: row.display_name,
    avatar: row.avatar ?? null,
    hideFromCompare: Boolean(row.hide_from_compare),
  };
}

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

function currentAuth(req) {
  const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
  if (!token) return null;
  const user = store.getUserBySession(sha256(token));
  return user ? publicUser(user) : null;
}

function requireAuth(req, res, next) {
  const user = currentAuth(req);
  if (!user) return res.status(401).json({ error: 'Please sign in.' });
  req.user = user;
  return next();
}

function sessionTokenFor(res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000;
  store.createSession(sha256(token), userId, expiresAt);
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: COOKIE_SECURE,
    path: '/',
    maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000,
  });
}

/* ------------------------------- auth -------------------------------- */

app.post('/api/auth/register', (req, res) => {
  if (!registerLimiter.check(`register:${req.ip || 'unknown'}`)) {
    return res.status(429).json({ error: 'Too many sign-up tries. Please wait a bit and try again.' });
  }
  const username = cleanText(req.body?.username, 20).toLowerCase();
  const displayName = cleanText(req.body?.displayName, 32);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!/^[a-z0-9_]{3,20}$/.test(username)) {
    return res
      .status(400)
      .json({ error: 'Username must be 3 to 20 characters using letters, numbers, or underscores.' });
  }
  if (!displayName) return res.status(400).json({ error: 'Please enter your name.' });
  if (password.length < 8 || password.length > 128) {
    return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  }
  if (store.getUserByUsername(username)) {
    return res.status(409).json({ error: 'That username is already taken.' });
  }

  const user = store.createUser({ username, displayName, passwordHash: hashPassword(password) });
  sessionTokenFor(res, user.id);
  broadcastPresence();
  return res.status(201).json({ user: publicUser(user) });
});

app.post('/api/auth/login', (req, res) => {
  const username = cleanText(req.body?.username, 40).toLowerCase();
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!loginLimiter.check(`login:${req.ip || 'unknown'}:${username}`)) {
    return res.status(429).json({ error: 'Too many sign-in tries. Please wait 10 minutes and try again.' });
  }
  const user = username ? store.getUserByUsername(username) : null;

  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Username or password is not correct.' });
  }
  sessionTokenFor(res, user.id);
  return res.json({ user: publicUser(user) });
});

app.post('/api/auth/logout', (req, res) => {
  const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
  if (token) store.deleteSession(sha256(token));
  res.clearCookie(COOKIE_NAME, { httpOnly: true, sameSite: 'lax', secure: COOKIE_SECURE, path: '/' });
  return res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

app.get('/api/health', (req, res) => {
  let dbOk = true;
  try {
    store.db.prepare('SELECT 1 AS ok').get();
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

/* --------------------------- Google / GitHub sign-in ------------------ */

class OAuthUserError extends Error {}

function oauthReady(provider) {
  const config = OAUTH_PROVIDERS[provider];
  return Boolean(config && config.clientId && config.clientSecret);
}

function oauthBaseUrl(req) {
  if (OAUTH_APP_URL) return OAUTH_APP_URL;
  return `${req.protocol}://${req.get('host')}`;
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

function uniqueUsername(hint) {
  let base = String(hint || '')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (base.length < 3) base = `user_${base}`;
  base = base.slice(0, 16);
  let candidate = base;
  let counter = 1;
  while (store.getUserByUsername(candidate)) {
    counter += 1;
    const suffix = String(counter);
    candidate = `${base.slice(0, 20 - suffix.length)}${suffix}`;
  }
  return candidate;
}

function resolveOAuthUser(provider, profile) {
  const linked = store.getUserByOAuth(provider, profile.providerId);
  if (linked) return linked;

  if (profile.email) {
    const byEmail = store.getUserByEmail(profile.email);
    if (byEmail) {
      const existingId = provider === 'google' ? byEmail.google_id : byEmail.github_id;
      if (existingId && existingId !== profile.providerId) {
        throw new OAuthUserError('This email is already linked to a different sign-in.');
      }
      return store.linkOAuth(byEmail.id, provider, profile.providerId, profile.email, profile.avatar);
    }
  }

  const username = uniqueUsername(profile.usernameHint);
  return store.createOAuthUser({
    username,
    displayName: cleanText(profile.name, 32) || username,
    email: profile.email,
    provider,
    providerId: profile.providerId,
    avatar: profile.avatar,
  });
}

app.get('/api/auth/providers', (req, res) => {
  res.json({ google: oauthReady('google'), github: oauthReady('github') });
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
  const url =
    provider === 'google'
      ? new URL('https://accounts.google.com/o/oauth2/v2/auth')
      : new URL('https://github.com/login/oauth/authorize');
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', provider === 'google' ? 'openid email profile' : 'read:user user:email');
  url.searchParams.set('state', state);
  if (provider === 'google') url.searchParams.set('prompt', 'select_account');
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
        : await fetchGithubProfile(code, redirectUri, config);
    const user = resolveOAuthUser(provider, profile);
    sessionTokenFor(res, user.id);
    broadcastPresence();
    return res.redirect('/');
  } catch (error) {
    console.error(`${config.label} sign-in error:`, error?.message || error);
    return oauthErrorRedirect(
      res,
      error instanceof OAuthUserError
        ? error.message
        : `${config.label} sign-in did not work. Please try again.`,
    );
  }
});

/* ------------------------------ profile ------------------------------ */

app.patch('/api/profile', requireAuth, (req, res) => {
  const current = store.getUserById(req.user.id);
  if (!current) return res.status(401).json({ error: 'Please sign in.' });

  const username =
    req.body?.username !== undefined ? cleanText(req.body.username, 20).toLowerCase() : current.username;
  const displayName =
    req.body?.displayName !== undefined ? cleanText(req.body.displayName, 32) : current.display_name;
  let avatar = current.avatar ?? null;

  if (req.body?.avatar !== undefined) {
    if (req.body.avatar === null || req.body.avatar === '') {
      avatar = null;
    } else if (
      typeof req.body.avatar === 'string' &&
      req.body.avatar.length <= 700_000 &&
      AVATAR_PATTERN.test(req.body.avatar)
    ) {
      avatar = req.body.avatar;
    } else {
      return res
        .status(400)
        .json({ error: 'That photo could not be used. Choose a PNG, JPG, or WebP image.' });
    }
  }

  if (!/^[a-z0-9_]{3,20}$/.test(username)) {
    return res
      .status(400)
      .json({ error: 'Username must be 3 to 20 characters using letters, numbers, or underscores.' });
  }
  if (!displayName) return res.status(400).json({ error: 'Please enter your name.' });

  const taken = store.getUserByUsername(username);
  if (taken && Number(taken.id) !== req.user.id) {
    return res.status(409).json({ error: 'That username is already taken.' });
  }

  if (req.body?.hideFromCompare !== undefined && typeof req.body.hideFromCompare !== 'boolean') {
    return res.status(400).json({ error: 'Send hideFromCompare as true or false.' });
  }

  store.updateUserProfile(req.user.id, { username, displayName, avatar });
  if (req.body?.hideFromCompare !== undefined) {
    store.setUserPrivacy(req.user.id, { hideFromCompare: req.body.hideFromCompare });
  }
  const updated = publicUser(store.getUserById(req.user.id));
  updateConnectedProfile(updated);
  return res.json({ user: updated });
});

/* ----------------------------- dashboard ----------------------------- */

app.get('/api/dashboard', requireAuth, (req, res) => {
  res.json(store.getDashboard(req.user.id));
});

app.get('/api/stats/daily', requireAuth, (req, res) => {
  const days = Number(req.query.days) || 7;
  res.json(store.getDailyStats(req.user.id, days));
});

/* ------------------------------- tasks ------------------------------- */

app.get('/api/tasks', requireAuth, (req, res) => {
  res.json({ tasks: store.listTasks(req.user.id) });
});

app.post('/api/tasks', requireAuth, (req, res) => {
  const title = cleanText(req.body?.title, 120);
  if (!title) return res.status(400).json({ error: 'Please enter a task.' });
  return res.status(201).json({ task: store.createTask(req.user.id, title) });
});

app.patch('/api/tasks/:id', requireAuth, (req, res) => {
  const taskId = Number(req.params.id);
  if (!Number.isInteger(taskId) || taskId < 1) return res.status(404).json({ error: 'Task not found.' });
  const existing = store.getTask(req.user.id, taskId);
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
    store.updateTaskTitle(req.user.id, taskId, title);
  }

  const task = wantsDone ? store.setTaskDone(req.user.id, taskId, req.body.done) : store.getTask(req.user.id, taskId);
  return res.json({ task, dashboard: store.getDashboard(req.user.id) });
});

app.delete('/api/tasks/:id', requireAuth, (req, res) => {
  const taskId = Number(req.params.id);
  const removed = Number.isInteger(taskId) ? store.removeTask(req.user.id, taskId) : false;
  if (!removed) return res.status(404).json({ error: 'Task not found.' });
  return res.json({ ok: true, dashboard: store.getDashboard(req.user.id) });
});

/* --------------------------- focus sessions -------------------------- */

app.post('/api/sessions', requireAuth, (req, res) => {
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
    const task = Number.isInteger(candidate) ? store.getTask(req.user.id, candidate) : null;
    if (task) taskId = task.id;
  }

  const session = store.logFocusSession(req.user.id, taskId, seconds);
  return res.status(201).json({ session, dashboard: store.getDashboard(req.user.id) });
});

/* ----------------------------- leaderboard --------------------------- */

app.get('/api/leaderboard', requireAuth, (req, res) => {
  const requested = String(req.query.range ?? 'week');
  const range = ['today', 'week', 'all'].includes(requested) ? requested : 'week';
  const board = store.getLeaderboard(range);
  const rows = board.rows.map((row, index) => ({
    ...row,
    rank: index + 1,
    isMe: row.userId === req.user.id,
  }));
  res.json({ range, rows });
});

/* -------------------------------- chat ------------------------------- */

app.get('/api/chat/messages', requireAuth, (req, res) => {
  const withParam = String(req.query.with ?? 'group');
  let recipientId = null;

  if (withParam !== 'group') {
    recipientId = Number(withParam);
    if (!Number.isInteger(recipientId) || recipientId < 1) {
      return res.status(400).json({ error: 'Choose a friend or the group chat.' });
    }
    if (recipientId === req.user.id) {
      return res.status(400).json({ error: 'Choose a friend to message.' });
    }
    if (!store.getUserById(recipientId)) {
      return res.status(404).json({ error: 'That person no longer has an account.' });
    }
  }

  return res.json({ messages: store.listMessages(req.user.id, recipientId) });
});

/* ------------------------------- rooms ------------------------------- */

app.get('/api/rooms', requireAuth, (req, res) => {
  res.json({ rooms: store.listRooms() });
});

app.post('/api/rooms', requireAuth, (req, res) => {
  const name = cleanText(req.body?.name, 40);
  if (!name) return res.status(400).json({ error: 'Please enter a room name.' });
  const room = store.createRoom(name, req.user.id);
  broadcastLobby();
  return res.status(201).json({ room });
});

/* ----------------------------- learning log -------------------------- */

function cleanDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T12:00:00`);
  if (Number.isNaN(date.getTime()) || store.dayKey(date) !== value) return null;
  return value;
}

app.get('/api/activity', requireAuth, (req, res) => {
  res.json({ entries: store.listActivities(req.user.id) });
});

app.get('/api/activity/summary', requireAuth, (req, res) => {
  const range = ['week', 'month', 'all'].includes(String(req.query.range))
    ? String(req.query.range)
    : 'week';
  res.json(store.getActivitySummary(req.user.id, range));
});

app.post('/api/activity', requireAuth, (req, res) => {
  const kind = store.ACTIVITY_KINDS.includes(req.body?.kind) ? req.body.kind : 'other';
  const name = cleanText(req.body?.name, 40);
  const topic = cleanText(req.body?.topic, 120);
  const minutes = Number(req.body?.minutes);

  if (!name) return res.status(400).json({ error: 'Please enter the tool or website name.' });
  if (!topic) return res.status(400).json({ error: 'Please say what you learned.' });
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 12 * 60) {
    return res.status(400).json({ error: 'Enter a time between 1 minute and 12 hours.' });
  }

  const today = store.dayKey();
  let day = today;
  if (req.body?.day != null && req.body.day !== '') {
    const parsed = cleanDay(req.body.day);
    if (!parsed) return res.status(400).json({ error: 'Please pick a valid day.' });
    if (parsed > today) return res.status(400).json({ error: 'You cannot log time for a future day.' });
    day = parsed;
  }

  const entry = store.createActivity(req.user.id, {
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
app.patch('/api/activity/:id', requireAuth, (req, res) => {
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

  const entry = store.updateActivity(req.user.id, id, { kind, name, topic });
  if (!entry) return res.status(404).json({ error: 'Entry not found.' });
  return res.json({ entry });
});

app.delete('/api/activity/auto', requireAuth, (req, res) => {
  const removed = store.clearAutoActivities(req.user.id);
  return res.json({ ok: true, removed });
});

app.delete('/api/activity/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const removed = Number.isInteger(id) ? store.removeActivity(req.user.id, id) : false;
  if (!removed) return res.status(404).json({ error: 'Entry not found.' });
  return res.json({ ok: true });
});

/* ----------------------- public share and tracker -------------------- */

app.get('/api/share', requireAuth, (req, res) => {
  res.json(store.getShareInfo(req.user.id));
});

app.post('/api/share', requireAuth, (req, res) => {
  // Turning sharing on also makes sure a tracker token exists for the helpers.
  // The plain-text token is returned only when it is created here.
  const token = store.ensureShareToken(req.user.id);
  const trackerToken = store.ensureTrackerToken(req.user.id);
  return res.json({ shareToken: token, trackerToken, trackerTokenSet: true });
});

app.delete('/api/share', requireAuth, (req, res) => {
  store.disableShare(req.user.id);
  return res.json({ ok: true });
});

app.post('/api/tracker/token', requireAuth, (req, res) => {
  if (req.body?.revoke === true) {
    store.revokeTrackerToken(req.user.id);
    return res.json({ trackerToken: null, trackerTokenSet: false });
  }
  return res.json({ trackerToken: store.rotateTrackerToken(req.user.id), trackerTokenSet: true });
});

app.delete('/api/tracker/token', requireAuth, (req, res) => {
  store.revokeTrackerToken(req.user.id);
  return res.json({ ok: true, trackerTokenSet: false });
});

function cleanTrackerKey(value) {
  if (typeof value !== 'string') return '';
  const key = value.trim();
  return /^[A-Za-z0-9_.:-]{8,80}$/.test(key) ? key : '';
}

app.post('/api/tracker/activity', (req, res) => {
  const header = String(req.headers.authorization || '');
  const token = header.startsWith('Bearer ')
    ? header.slice(7).trim()
    : typeof req.body?.token === 'string'
      ? req.body.token
      : '';
  const user = store.getUserByTrackerToken(token);
  if (!user) return res.status(401).json({ error: 'Tracker token is not correct.' });
  if (!trackerLimiter.check(`tracker:${user.id}`)) {
    return res.status(429).json({ error: 'Too many tracker updates. Please wait a minute.' });
  }

  const entries = Array.isArray(req.body?.entries) ? req.body.entries.slice(0, 100) : [];
  if (entries.length === 0) return res.json({ saved: 0, skipped: 0 });

  const nowMs = Date.now();
  const earliestMs = nowMs - 24 * 60 * 60 * 1000;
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
    if (idKey && store.trackerIdExists(user.id, idKey)) {
      skipped += 1;
      continue;
    }

    if (source === 'extension') {
      // Browser-extension time has priority. Remove overlapping PC-tracker browser time.
      store.trimPcTrackerOverlap(user.id, startMs, endMs);
    } else {
      // PC tracker: drop time that was already counted (retries, double reports, extension time).
      const overlap = store.trackerOverlapSeconds(user.id, startMs, endMs);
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

    const entry = store.createActivity(user.id, {
      kind,
      name,
      topic: cleanText(item?.topic ?? item?.title, 120) || name,
      seconds: rawSeconds,
      day: store.dayKey(new Date(startMs)),
      source: 'tracker',
    });
    store.recordTrackerEvent({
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

function voiceIceServers(user) {
  const servers = [];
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
  if (turnUrls.length > 0) {
    const secret = process.env.TURN_SECRET || '';
    const ttl = Math.min(86_400, Math.max(60, Number(process.env.TURN_TTL_SECONDS) || 3600));
    if (secret) {
      // Short-lived TURN credentials (coturn REST API style).
      const username = `${Math.floor(Date.now() / 1000) + ttl}:${user.id}`;
      const credential = crypto.createHmac('sha1', secret).update(username).digest('base64');
      servers.push({ urls: turnUrls, username, credential });
    } else if (process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
      servers.push({ urls: turnUrls, username: process.env.TURN_USERNAME, credential: process.env.TURN_CREDENTIAL });
    }
  }
  return servers;
}

app.get('/api/voice/config', requireAuth, (req, res) => {
  res.json({ iceServers: voiceIceServers(req.user) });
});

app.get('/api/public/share/:token', (req, res) => {
  const data = store.getPublicShare(String(req.params.token));
  if (!data) return res.status(404).json({ error: 'This stats link is not active.' });
  return res.json(data);
});

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Not found.' });
});

/* --------------------------- realtime layer -------------------------- */

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

/** roomId -> Map<userId, client> (people currently inside a study room) */
const roomPresence = new Map();
/** callKey -> Map<userId, client> (room calls, group call, or one private call) */
const callPresence = new Map();
/** userId -> client (one live tab per person) */
const clientsByUser = new Map();
const clientsByWs = new Map();

function send(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
}

function sendError(client, message) {
  send(client.ws, { type: 'error', message });
}

function idleStatus() {
  return { kind: 'idle', endsAt: null, taskTitle: null };
}

function publicPeer(client) {
  return {
    userId: client.userId,
    username: client.username,
    displayName: client.displayName,
    avatar: client.avatar,
  };
}

function publicMember(client, roomId) {
  return {
    ...publicPeer(client),
    voice: client.callKey === `room:${roomId}`,
    speaking: Boolean(client.speaking),
    status: client.status,
  };
}

function roomMembers(roomId) {
  const presence = roomPresence.get(roomId);
  return presence ? [...presence.values()].map((client) => publicMember(client, roomId)) : [];
}

function buildLobby() {
  return store.listRooms().map((room) => {
    const members = roomMembers(room.id);
    return { ...room, onlineCount: members.length, members };
  });
}

function buildGroupCall() {
  const presence = callPresence.get('group');
  const members = presence ? [...presence.values()].map(publicPeer) : [];
  return { count: members.length, members };
}

function broadcastLobby() {
  const rooms = buildLobby();
  for (const client of clientsByUser.values()) send(client.ws, { type: 'lobby', rooms });
}

function broadcastCalls() {
  const group = buildGroupCall();
  for (const client of clientsByUser.values()) send(client.ws, { type: 'calls.update', group });
}

function broadcastPresence() {
  const users = store.getDirectoryUsers().map((user) => {
    const connected = clientsByUser.get(user.userId);
    return {
      ...user,
      online: Boolean(connected),
      status: connected ? connected.status : { kind: 'idle', endsAt: null, taskTitle: null },
    };
  });
  for (const client of clientsByUser.values()) send(client.ws, { type: 'presence', users });
}

function broadcastRoomState(roomId) {
  const room = store.getRoom(roomId);
  const presence = roomPresence.get(roomId);
  if (!room || !presence) return;
  const payload = {
    type: 'room.state',
    room: { ...room, members: [...presence.values()].map((client) => publicMember(client, roomId)) },
  };
  for (const client of presence.values()) send(client.ws, payload);
}

function updateConnectedProfile(user) {
  const client = clientsByUser.get(user.id);
  if (client) {
    client.username = user.username;
    client.displayName = user.displayName;
    client.avatar = user.avatar;
    if (client.roomId != null) broadcastRoomState(client.roomId);
    broadcastLobby();
  }
  broadcastPresence();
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
    // If the other person is not in the call, they are only being rung.
    if (otherClient && !presence.has(otherId)) {
      send(otherClient.ws, { type: 'call.cancelled', callKey: key, fromUserId: client.userId });
    }
  }

  if (presence.size === 0) callPresence.delete(key);
}

function afterCallChange(client) {
  if (client.roomId != null) broadcastRoomState(client.roomId);
  broadcastLobby();
  broadcastCalls();
}

function removeFromRoom(client) {
  const roomId = client.roomId;
  if (roomId == null) return;
  if (client.callKey === `room:${roomId}`) leaveCall(client);
  client.roomId = null;

  const presence = roomPresence.get(roomId);
  if (!presence) return;
  presence.delete(client.userId);
  if (presence.size === 0) roomPresence.delete(roomId);
  else broadcastRoomState(roomId);
}

function cleanupClient(client) {
  if (client.closed) return;
  client.closed = true;
  removeFromRoom(client);
  if (client.callKey != null) leaveCall(client);
  if (clientsByUser.get(client.userId) === client) clientsByUser.delete(client.userId);
  clientsByWs.delete(client.ws);
  broadcastLobby();
  broadcastCalls();
  broadcastPresence();
}

function forwardSignal(client, msg, target) {
  if (
    !target ||
    target.userId === client.userId ||
    client.callKey == null ||
    client.callKey !== target.callKey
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

function handleMessage(client, raw) {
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
      if (!store.getRoom(roomId)) {
        return sendError(client, 'Room not found. It may have been removed.');
      }
      if (client.roomId === roomId) {
        broadcastRoomState(roomId);
        return;
      }
      if (client.roomId != null) removeFromRoom(client);
      client.roomId = roomId;
      let presence = roomPresence.get(roomId);
      if (!presence) {
        presence = new Map();
        roomPresence.set(roomId, presence);
      }
      presence.set(client.userId, client);
      broadcastRoomState(roomId);
      broadcastLobby();
      broadcastCalls();
      return;
    }

    case 'room.leave': {
      if (client.roomId == null) return;
      removeFromRoom(client);
      broadcastLobby();
      broadcastCalls();
      return;
    }

    case 'voice.join': {
      let key;
      if (msg.scope === 'room') {
        const roomId = Number(msg.roomId ?? client.roomId);
        if (client.roomId == null || roomId !== client.roomId) {
          return sendError(client, 'Join the room before starting its call.');
        }
        key = `room:${client.roomId}`;
      } else if (msg.scope === 'group') {
        key = 'group';
      } else if (msg.scope === 'dm') {
        const targetId = Number(msg.toUserId);
        if (!Number.isInteger(targetId) || targetId === client.userId) {
          return sendError(client, 'Choose a friend to call.');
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
      const existingPeers = [...presence.values()].map(publicPeer);
      presence.set(client.userId, client);
      client.callKey = key;

      send(client.ws, { type: 'voice.joined', peers: existingPeers, key });
      for (const other of presence.values()) {
        if (other.userId !== client.userId) {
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

      afterCallChange(client);
      return;
    }

    case 'voice.leave': {
      if (client.callKey == null) return;
      leaveCall(client);
      afterCallChange(client);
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
          if (other.userId !== client.userId) {
            send(other.ws, { type: 'voice.speaking', userId: client.userId, speaking });
          }
        }
      }
      if (client.roomId != null) broadcastRoomState(client.roomId);
      return;
    }

    case 'call.decline': {
      const caller = clientsByUser.get(Number(msg.fromUserId));
      if (caller) {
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
      forwardSignal(client, msg, clientsByUser.get(Number(msg.to)));
      return;
    }

    case 'status.update': {
      const kind = ['idle', 'focus', 'break'].includes(msg.kind) ? msg.kind : 'idle';
      const endsAt =
        kind !== 'idle' && typeof msg.endsAt === 'number' && Number.isFinite(msg.endsAt)
          ? msg.endsAt
          : null;
      const taskTitle = typeof msg.taskTitle === 'string' ? cleanText(msg.taskTitle, 80) || null : null;
      client.status = { kind, endsAt, taskTitle };
      if (client.roomId != null) broadcastRoomState(client.roomId);
      broadcastPresence();
      return;
    }

    case 'chat.send': {
      const body = cleanMessage(msg.body, 1000);
      if (!body) return sendError(client, 'Write a message first.');
      let recipientId = null;
      if (msg.toUserId != null) {
        recipientId = Number(msg.toUserId);
        if (!Number.isInteger(recipientId) || recipientId === client.userId) {
          return sendError(client, 'Choose a friend to message.');
        }
        if (!store.getUserById(recipientId)) {
          return sendError(client, 'That person no longer has an account.');
        }
      }
      const message = store.createMessage(client.userId, recipientId, body);
      if (recipientId == null) {
        for (const other of clientsByUser.values()) send(other.ws, { type: 'chat.message', message });
      } else {
        send(client.ws, { type: 'chat.message', message });
        const recipient = clientsByUser.get(recipientId);
        if (recipient) send(recipient.ws, { type: 'chat.message', message });
      }
      return;
    }

    default:
      return;
  }
}

wss.on('connection', (ws, _req, user) => {
  const existing = clientsByUser.get(user.id);
  if (existing) {
    existing.closed = true;
    clientsByUser.delete(existing.userId);
    clientsByWs.delete(existing.ws);
    removeFromRoom(existing);
    if (existing.callKey != null) leaveCall(existing);
    existing.ws.close(4000, 'Opened in another tab');
  }

  const client = {
    ws,
    userId: user.id,
    username: user.username,
    displayName: user.displayName,
    avatar: user.avatar,
    roomId: null,
    callKey: null,
    speaking: false,
    status: idleStatus(),
    closed: false,
  };

  clientsByUser.set(client.userId, client);
  clientsByWs.set(ws, client);
  ws.isAlive = true;

  ws.on('pong', () => {
    ws.isAlive = true;
  });
  ws.on('message', (data) => {
    if (client.closed) return;
    try {
      handleMessage(client, data);
    } catch (error) {
      console.error('Realtime message error:', error);
      sendError(client, 'Something went wrong in the live connection.');
    }
  });
  ws.on('close', () => cleanupClient(client));
  ws.on('error', () => cleanupClient(client));

  send(ws, { type: 'hello', rooms: buildLobby(), groupCall: buildGroupCall() });
  broadcastLobby();
  broadcastCalls();
  broadcastPresence();
});

server.on('upgrade', (req, socket, head) => {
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

  const user = currentAuth(req);
  if (!user) {
    socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }

  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req, user));
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 30_000);

wss.on('close', () => clearInterval(heartbeat));

/* --------------------------- static frontend ------------------------- */

const distDir = path.join(__dirname, '..', 'dist');
const indexFile = path.join(distDir, 'index.html');

if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.use((req, res, next) => {
    if (
      req.method === 'GET' &&
      !req.path.startsWith('/api') &&
      req.path !== '/ws' &&
      fs.existsSync(indexFile)
    ) {
      res.set('Cache-Control', 'no-cache');
      return res.type('html').send(fs.readFileSync(indexFile, 'utf8'));
    }
    return next();
  });
}

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = Number(err?.status) || 500;
  if (status >= 500) console.error('Server error:', err);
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

/* -------------------------------- start ------------------------------ */

store.deleteExpiredSessions();
const sessionCleanup = setInterval(() => store.deleteExpiredSessions(), 6 * 60 * 60 * 1000);
sessionCleanup.unref?.();

server.listen(PORT, HOST, () => {
  console.log(`Wthme server is running at http://${HOST}:${PORT}`);
  console.log(
    `Data file: ${path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'study.db')}`,
  );
});

function shutdown() {
  for (const ws of wss.clients) ws.terminate();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 3000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
