import fs from 'node:fs';

// Structured logging with secret redaction, plus optional Sentry error tracking.
// Nothing here ever logs passwords, session tokens, tracker tokens, reset tokens,
// cookies, or private message bodies.

const SECRET_KEY = /pass|secret|token|authorization|cookie|session|credential|otp|reset/i;
const PRIVATE_KEY = /^(body|message|text|content|email|ip|userAgent|sdp|candidate)$/i;

// Some live credentials travel inside URL paths (public share links, room
// invite accepts, password-reset status checks) or query strings
// (reset/verify links). The request logger records paths, so those segments
// must be blanked before anything is written, or a log reader could replay
// a still-valid token.
const TOKEN_PATH_PATTERNS = [
  /(\/api\/public\/share\/)[^/?#\s]+/gi,
  /(\/api\/auth\/reset-password\/)[^/?#\s]+/gi,
  /(\/api\/invites\/)[^/?#\s]+/gi,
  /(\/share\/)[^/?#\s]+/gi,
  /(\/reset-password\?[^\s]*?\btoken=)[^&#\s]+/gi,
  /([?&](?:token|code|verifyEmail|invite|shareToken|trackerToken)=)[^&#\s]+/gi,
];

export function redactPath(value) {
  let out = String(value ?? '');
  for (const pattern of TOKEN_PATH_PATTERNS) out = out.replace(pattern, '$1[redacted]');
  return out;
}

export function redact(value, depth = 0) {
  if (value == null) return value;
  if (depth > 4) return '[truncated]';
  if (typeof value === 'string') {
    // Hide bearer tokens and long opaque secrets that might sit inside strings.
    return redactPath(value)
      .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
      .replace(/nook_session=[^;\s]+/gi, 'nook_session=[redacted]')
      .slice(0, 500);
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => redact(item, depth + 1));
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined) continue;
    if (SECRET_KEY.test(key) || PRIVATE_KEY.test(key)) {
      out[key] = '[redacted]';
    } else if (key === 'stack' || key === 'message') {
      out[key] = redact(String(item), depth + 1);
    } else {
      out[key] = redact(item, depth + 1);
    }
  }
  return out;
}

function safeError(error) {
  if (!error) return undefined;
  const out = {
    name: error.name || 'Error',
    message: redact(String(error.message || error)),
    stack: typeof error.stack === 'string' ? redact(error.stack.split('\n').slice(0, 8).join('\n')) : undefined,
  };
  if (error.code) out.code = error.code;
  if (error.status) out.status = error.status;
  return out;
}

function parseDsn(dsn) {
  try {
    const url = new URL(dsn);
    const key = url.username;
    const projectId = url.pathname.replace(/^\//, '');
    if (!key || !projectId) return null;
    return {
      key,
      projectId,
      envelopeUrl: `${url.protocol}//${url.host}/api/${projectId}/envelope/`,
    };
  } catch {
    return null;
  }
}

export function createLogger(env = process.env) {
  const level = String(env.LOG_LEVEL || (env.NODE_ENV === 'test' ? 'error' : 'info')).toLowerCase();
  const quiet = env.NODE_ENV === 'test' && level === 'silent';
  const levels = { debug: 10, info: 20, warn: 30, error: 40, silent: 99 };
  const threshold = levels[level] ?? 20;
  const sentryDsn = env.SENTRY_DSN ? parseDsn(env.SENTRY_DSN) : null;
  const sentryEnvironment = env.SENTRY_ENVIRONMENT || env.NODE_ENV || 'development';
  let packageVersion = env.npm_package_version;
  if (!packageVersion) {
    try {
      packageVersion = JSON.parse(
        fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
      ).version;
    } catch {
      packageVersion = '0.0.0';
    }
  }
  const release = `wthme@${packageVersion}`;

  function write(levelName, event, meta) {
    if (quiet) return;
    if ((levels[levelName] ?? 20) < threshold) return;
    const payload = {
      time: new Date().toISOString(),
      level: levelName,
      service: 'wthme',
      event,
      ...(meta ? redact(meta) : {}),
    };
    const line = JSON.stringify(payload);
    if (levelName === 'error') console.error(line);
    else if (levelName === 'warn') console.warn(line);
    else console.log(line);
  }

  function sendSentry(levelName, event, meta, error) {
    if (!sentryDsn) return;
    const eventId = crypto.randomUUID().replace(/-/g, '');
    const body = {
      event_id: eventId,
      timestamp: Math.floor(Date.now() / 1000),
      platform: 'node',
      level: levelName === 'error' ? 'error' : 'warning',
      environment: sentryEnvironment,
      release,
      logger: 'wthme',
      message: { formatted: `${event}${error ? `: ${redact(String(error.message || error))}` : ''}` },
      tags: { event },
      extra: redact({ ...(meta || {}), error: safeError(error) }),
    };
    const envelope =
      JSON.stringify({ event_id: eventId, sent_at: new Date().toISOString() }) +
      '\n' +
      JSON.stringify({ type: 'event' }) +
      '\n' +
      JSON.stringify(body) +
      '\n';
    fetch(sentryDsn.envelopeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=wthme/${packageVersion}, sentry_key=${sentryDsn.key}`,
      },
      body: envelope,
    }).catch(() => undefined);
  }

  return {
    sentryEnabled: Boolean(sentryDsn),
    debug: (event, meta) => {
      write('debug', event, meta);
    },
    info: (event, meta) => {
      write('info', event, meta);
    },
    warn: (event, meta) => {
      write('warn', event, meta);
      sendSentry('warn', event, meta);
    },
    error: (event, errorOrMeta, maybeMeta) => {
      const error = errorOrMeta instanceof Error ? errorOrMeta : maybeMeta instanceof Error ? maybeMeta : null;
      const meta = errorOrMeta instanceof Error ? maybeMeta : errorOrMeta;
      const payload = { ...(meta && typeof meta === 'object' ? meta : {}), error: safeError(error) };
      write('error', event, payload);
      sendSentry('error', event, payload, error);
    },
    http: (req, res, durationMs) => {
      // Only path (never query string, which can hold one-time codes) and no
      // cookies. Token-bearing path segments are redacted: share, invite and
      // reset tokens are live credentials, not log material.
      write('info', 'http.request', {
        method: req.method,
        path: redactPath(String(req.path || '')).slice(0, 200),
        status: res.statusCode,
        durationMs: Math.round(durationMs),
      });
    },
  };
}
