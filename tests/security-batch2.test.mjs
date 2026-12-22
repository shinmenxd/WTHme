import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createClient, freePort, ROOT, sleep, startServer } from './helpers.mjs';

const PASSWORD = 'testpass123';

/** Spawn the server expecting it to refuse to start; resolves with its output. */
async function expectStartupRefusal(extraEnv) {
  const port = await freePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wthme-refuse-'));
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      WTHME_PORT: String(port),
      DATA_DIR: dataDir,
      COOKIE_SECURE: '0',
      APP_URL: '',
      WTHME_URL: '',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => {
    output += chunk;
  });
  child.stderr.on('data', (chunk) => {
    output += chunk;
  });
  try {
    const exitCode = await Promise.race([
      new Promise((resolve) => child.once('exit', resolve)),
      sleep(8000).then(() => null),
    ]);
    assert.notEqual(exitCode, null, `server kept running instead of refusing: ${output}`);
    assert.notEqual(exitCode, 0, `server exited cleanly instead of refusing: ${output}`);
    return output;
  } finally {
    child.kill('SIGKILL');
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

/** Raw HTTP request so tests control Host / forwarded headers exactly. */
function rawRequest(port, { method = 'GET', path: requestPath, headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path: requestPath,
        headers: {
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
          ...headers,
        },
      },
      (res) => {
        let text = '';
        res.on('data', (chunk) => {
          text += chunk;
        });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
      },
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function tokenFromMail(messages, pattern) {
  const message = [...messages].reverse().find((item) => pattern.test(item.text));
  assert.ok(message, `mail matching ${pattern} was not sent`);
  return { text: message.text, token: decodeURIComponent(message.text.match(pattern)[1]) };
}

async function registerVerifiedWithTokens(server, username, email) {
  const client = createClient(server.base);
  const registered = await client.post('/api/auth/register', {
    username,
    displayName: username,
    password: PASSWORD,
    email,
  });
  assert.equal(registered.status, 201, JSON.stringify(registered.data));
  const mail = await client.get('/api/dev/mail');
  const { token: verifyToken } = tokenFromMail(mail.data.messages, /verifyEmail=([^\s]+)/);
  assert.equal((await client.post('/api/auth/verify-email', { token: verifyToken })).status, 200);
  await client.patch('/api/account/privacy', { autoTracking: true });
  const share = await client.post('/api/share', { currentPassword: PASSWORD });
  assert.equal(share.status, 200, JSON.stringify(share.data));
  assert.ok(share.data.shareToken);
  assert.ok(share.data.trackerToken);
  return { client, user: registered.data.user, shareToken: share.data.shareToken, trackerToken: share.data.trackerToken };
}

test('production and staging refuse to start without APP_URL', async () => {
  const production = await expectStartupRefusal({ NODE_ENV: 'production' });
  assert.match(production, /APP_URL is not set/);
  const staging = await expectStartupRefusal({ NODE_ENV: 'staging' });
  assert.match(staging, /APP_URL is not set/);
  const invalid = await expectStartupRefusal({ NODE_ENV: 'production', APP_URL: 'not-a-url' });
  assert.match(invalid, /APP_URL must be a full http\(s\) address/);
});

test('dev mail outbox is off by default and only on with the explicit local flag', async () => {
  const byDefault = await startServer();
  try {
    const client = createClient(byDefault.base);
    assert.equal((await client.get('/api/dev/mail')).status, 404);
  } finally {
    await byDefault.stop();
  }

  const enabled = await startServer({ DEV_MAIL_OUTBOX: '1' });
  try {
    const client = createClient(enabled.base);
    const mail = await client.get('/api/dev/mail');
    assert.equal(mail.status, 200);
    assert.ok(Array.isArray(mail.data.messages));
  } finally {
    await enabled.stop();
  }

  // The flag must not open the outbox in a hosted environment.
  for (const nodeEnv of ['production', 'staging']) {
    const hosted = await startServer({
      NODE_ENV: nodeEnv,
      APP_URL: 'https://wthme.example.com',
      DEV_MAIL_OUTBOX: '1',
    });
    try {
      const client = createClient(hosted.base);
      assert.equal((await client.get('/api/dev/mail')).status, 404, `${nodeEnv} exposed dev mail`);
    } finally {
      await hosted.stop();
    }
  }
});

test('reset, verify and OAuth links cannot be poisoned through request headers', async () => {
  const server = await startServer({
    APP_URL: 'https://app.example.com',
    DEV_MAIL_OUTBOX: '1',
    GOOGLE_CLIENT_ID: 'test-client-id',
    GOOGLE_CLIENT_SECRET: 'test-client-secret',
  });
  try {
    const evilHeaders = {
      Host: 'evil.example',
      'X-Forwarded-Host': 'evil.example',
      'X-Forwarded-Proto': 'https',
    };
    const registered = await rawRequest(server.port, {
      method: 'POST',
      path: '/api/auth/register',
      headers: evilHeaders,
      body: { username: 'poison_check', displayName: 'Poison', password: PASSWORD, email: 'poison@example.com' },
    });
    assert.equal(registered.status, 201, registered.text);

    const client = createClient(server.base);
    let mail = await client.get('/api/dev/mail');
    const verify = tokenFromMail(mail.data.messages, /verifyEmail=([^\s]+)/);
    assert.ok(verify.text.includes('https://app.example.com/?verifyEmail='), verify.text);
    assert.ok(!verify.text.includes('evil.example'), verify.text);
    assert.equal((await client.post('/api/auth/verify-email', { token: verify.token })).status, 200);

    const forgot = await rawRequest(server.port, {
      method: 'POST',
      path: '/api/auth/forgot-password',
      headers: evilHeaders,
      body: { email: 'poison@example.com' },
    });
    assert.equal(forgot.status, 200, forgot.text);
    mail = await client.get('/api/dev/mail');
    const reset = tokenFromMail(mail.data.messages, /reset-password\?token=([^\s]+)/);
    assert.ok(reset.text.includes('https://app.example.com/reset-password?token='), reset.text);
    assert.ok(!reset.text.includes('evil.example'), reset.text);

    const oauth = await rawRequest(server.port, {
      path: '/api/auth/google/start',
      headers: evilHeaders,
    });
    assert.equal(oauth.status, 302, oauth.text);
    const location = new URL(oauth.headers.location);
    assert.equal(location.searchParams.get('redirect_uri'), 'https://app.example.com/api/auth/google/callback');
  } finally {
    await server.stop();
  }
});

test('forwarded host is ignored for OAuth when no proxy is trusted', async () => {
  const server = await startServer({
    GOOGLE_CLIENT_ID: 'test-client-id',
    GOOGLE_CLIENT_SECRET: 'test-client-secret',
  });
  try {
    const oauth = await rawRequest(server.port, {
      path: '/api/auth/google/start',
      headers: { 'X-Forwarded-Host': 'evil.example', 'X-Forwarded-Proto': 'https' },
    });
    assert.equal(oauth.status, 302, oauth.text);
    const redirectUri = new URL(oauth.headers.location).searchParams.get('redirect_uri');
    assert.ok(redirectUri.startsWith(`http://127.0.0.1:${server.port}/`), redirectUri);
    assert.ok(!redirectUri.includes('evil.example'), redirectUri);
  } finally {
    await server.stop();
  }
});

test('production request logs never contain live tokens from URL paths', async () => {
  const server = await startServer({
    NODE_ENV: 'production',
    APP_URL: 'https://wthme.example.com',
  });
  try {
    const alice = createClient(server.base);
    await alice.register('alice_logs', 'Alice', PASSWORD);
    await alice.patch('/api/account/privacy', { autoTracking: true });
    const share = await alice.post('/api/share', { currentPassword: PASSWORD });
    assert.equal(share.status, 200, JSON.stringify(share.data));
    const shareToken = share.data.shareToken;
    assert.ok(shareToken);

    const plantedReset = 'planted-reset-token-1234567890';
    const plantedInvite = 'planted-invite-token-1234567890';
    assert.equal((await alice.get(`/api/public/share/${shareToken}`)).status, 200);
    await alice.get(`/api/auth/reset-password/${plantedReset}`);
    await alice.post(`/api/invites/${plantedInvite}/accept`, {});
    await sleep(300);

    const logs = server.logs();
    assert.ok(logs.includes('http.request'), logs);
    assert.ok(!logs.includes(shareToken), 'share token leaked into logs');
    assert.ok(!logs.includes(plantedReset), 'reset token leaked into logs');
    assert.ok(!logs.includes(plantedInvite), 'invite token leaked into logs');
    assert.ok(logs.includes('/api/public/share/[redacted]'), logs);
    assert.ok(logs.includes('/api/auth/reset-password/[redacted]'), logs);
    assert.ok(logs.includes('/api/invites/[redacted]/accept'), logs);
  } finally {
    await server.stop();
  }
});

test('password reset revokes tracker and share tokens', async () => {
  const server = await startServer({ DEV_MAIL_OUTBOX: '1' });
  try {
    const { client, shareToken, trackerToken } = await registerVerifiedWithTokens(
      server,
      'reset_revoke',
      'reset-revoke@example.com',
    );
    const anon = createClient(server.base);
    const trackerHeaders = { Authorization: `Bearer ${trackerToken}` };
    assert.equal((await anon.post('/api/tracker/activity', { entries: [] }, trackerHeaders)).status, 200);
    assert.equal((await anon.get(`/api/public/share/${shareToken}`)).status, 200);

    assert.equal((await client.post('/api/auth/forgot-password', { email: 'reset-revoke@example.com' })).status, 200);
    const mail = await client.get('/api/dev/mail');
    const { token: resetToken } = tokenFromMail(mail.data.messages, /reset-password\?token=([^\s]+)/);
    assert.equal(
      (await anon.post('/api/auth/reset-password', { token: resetToken, password: 'newpass123' })).status,
      200,
    );

    assert.equal((await anon.post('/api/tracker/activity', { entries: [] }, trackerHeaders)).status, 401);
    assert.equal((await anon.get(`/api/public/share/${shareToken}`)).status, 404);

    const relogin = createClient(server.base);
    assert.equal(
      (await relogin.post('/api/auth/login', { username: 'reset_revoke', password: 'newpass123' })).status,
      200,
    );
    const info = await relogin.get('/api/share');
    assert.equal(info.data.shareToken, null);
    assert.equal(info.data.trackerTokenSet, false);
  } finally {
    await server.stop();
  }
});

test('account suspension revokes tracker and share tokens', async () => {
  const server = await startServer({
    DEV_MAIL_OUTBOX: '1',
    ADMIN_USERNAME: 'admin_batch2',
    ADMIN_PASSWORD: 'adminpass123',
  });
  try {
    const { user, shareToken, trackerToken } = await registerVerifiedWithTokens(
      server,
      'suspend_revoke',
      'suspend-revoke@example.com',
    );
    const anon = createClient(server.base);
    const trackerHeaders = { Authorization: `Bearer ${trackerToken}` };
    assert.equal((await anon.post('/api/tracker/activity', { entries: [] }, trackerHeaders)).status, 200);
    assert.equal((await anon.get(`/api/public/share/${shareToken}`)).status, 200);

    const admin = createClient(server.base);
    assert.equal(
      (await admin.post('/api/auth/login', { username: 'admin_batch2', password: 'adminpass123' })).status,
      200,
    );
    const suspended = await admin.post(`/api/admin/users/${user.id}/suspend`, { days: 7, reason: 'test' });
    assert.equal(suspended.status, 200, JSON.stringify(suspended.data));

    assert.equal((await anon.post('/api/tracker/activity', { entries: [] }, trackerHeaders)).status, 401);
    assert.equal((await anon.get(`/api/public/share/${shareToken}`)).status, 404);
    const login = createClient(server.base);
    assert.equal(
      (await login.post('/api/auth/login', { username: 'suspend_revoke', password: PASSWORD })).status,
      403,
    );
  } finally {
    await server.stop();
  }
});
