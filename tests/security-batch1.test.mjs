import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createClient, freePort, ROOT, sleep, startServer, wsConnect } from './helpers.mjs';

const PASSWORD = 'testpass123';

test('current password is enforced for password change and account deletion', async () => {
  const server = await startServer();
  try {
    const alice = createClient(server.base);
    await alice.register('alice_secure', 'Alice', PASSWORD);
    assert.equal((await alice.get('/api/auth/me')).data.user.hasPassword, true);

    const wrongChange = await alice.post('/api/account/password', {
      currentPassword: 'wrong-password',
      newPassword: 'newpass123',
    });
    assert.equal(wrongChange.status, 400);
    const stillOld = createClient(server.base);
    assert.equal(
      (await stillOld.post('/api/auth/login', { username: 'alice_secure', password: PASSWORD })).status,
      200,
    );

    const wrongDelete = await alice.del('/api/account', {
      confirmation: 'alice_secure',
      password: 'wrong-password',
    });
    assert.equal(wrongDelete.status, 400);
    assert.equal((await alice.get('/api/auth/me')).status, 200);

    const changed = await alice.post('/api/account/password', {
      currentPassword: PASSWORD,
      newPassword: 'newpass123',
    });
    assert.equal(changed.status, 200);
    const relogin = createClient(server.base);
    assert.equal(
      (await relogin.post('/api/auth/login', { username: 'alice_secure', password: 'newpass123' })).status,
      200,
    );
  } finally {
    await server.stop();
  }
});

test('sensitive actions require re-authentication', async () => {
  const server = await startServer();
  try {
    const alice = createClient(server.base);
    await alice.register('alice_reauth', 'Alice', PASSWORD);
    await alice.patch('/api/account/privacy', { autoTracking: true });

    for (const attempt of [
      () => alice.post('/api/account/email', { email: 'alice-new@example.com' }),
      () => alice.post('/api/account/email', { email: 'alice-new@example.com', currentPassword: 'wrong-password' }),
      () => alice.post('/api/share'),
      () => alice.post('/api/tracker/token'),
      () => alice.post('/api/account/export'),
      () => alice.get('/api/account/export'),
      () => alice.del('/api/account/sessions/others'),
      () => alice.del('/api/account/sessions', { currentPassword: 'wrong-password' }),
    ]) {
      const result = await attempt();
      assert.equal(result.status, 403, JSON.stringify(result.data));
      assert.equal(result.data.code, 'reauth_required');
    }

    assert.equal(
      (await alice.post('/api/account/email', { email: 'alice-new@example.com', currentPassword: PASSWORD })).status,
      200,
    );
    assert.equal((await alice.post('/api/share', { currentPassword: PASSWORD })).status, 200);
    assert.ok((await alice.post('/api/tracker/token', { currentPassword: PASSWORD })).data.trackerToken);
    assert.equal((await alice.post('/api/account/export', { currentPassword: PASSWORD })).status, 200);
    assert.equal(
      (await alice.del('/api/account/sessions/others', { currentPassword: PASSWORD })).status,
      200,
    );
  } finally {
    await server.stop();
  }
});

test('revoking other sessions closes their live WebSocket', async () => {
  const server = await startServer();
  try {
    const alice = createClient(server.base);
    await alice.register('alice_ws', 'Alice', PASSWORD);
    const second = createClient(server.base);
    assert.equal(
      (await second.post('/api/auth/login', { username: 'alice_ws', password: PASSWORD })).status,
      200,
    );
    const secondWs = wsConnect(server.base, second.cookie);
    await secondWs.opened();
    await secondWs.waitFor('hello');
    const closed = new Promise((resolve) => secondWs.socket.once('close', resolve));

    const revoked = await alice.del('/api/account/sessions/others', { currentPassword: PASSWORD });
    assert.equal(revoked.status, 200);
    await Promise.race([
      closed,
      sleep(3000).then(() => {
        throw new Error('revoked session WebSocket stayed open');
      }),
    ]);
    assert.equal((await second.get('/api/auth/me')).status, 401);
  } finally {
    await server.stop();
  }
});

async function startOnDataDir(dataDir, extraEnv = {}) {
  const port = await freePort();
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      WTHME_PORT: String(port),
      DATA_DIR: dataDir,
      COOKIE_SECURE: '0',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (chunk) => { logs += chunk; });
  child.stderr.on('data', (chunk) => { logs += chunk; });
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15_000;
  for (;;) {
    if (child.exitCode != null) throw new Error(`Server exited early: ${logs}`);
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) break;
    } catch {
      // Keep waiting.
    }
    if (Date.now() > deadline) throw new Error(`Server did not start: ${logs}`);
    await sleep(100);
  }
  return {
    base,
    async stop() {
      child.kill();
      await Promise.race([
        new Promise((resolve) => child.once('exit', resolve)),
        sleep(2000).then(() => child.kill('SIGKILL')),
      ]);
      await sleep(100);
    },
  };
}

test('pre-registered admin username is not promoted on restart', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wthme-admin-'));
  try {
    let server = await startOnDataDir(dataDir);
    const mallory = createClient(server.base);
    await mallory.register('mallory_admin', 'Mallory', 'mallorypass123');
    await server.stop();

    server = await startOnDataDir(dataDir, {
      ADMIN_USERNAME: 'mallory_admin',
      ADMIN_USERNAMES: 'mallory_admin',
      ADMIN_PASSWORD: 'operatorpass123',
    });
    try {
      const login = createClient(server.base);
      const result = await login.post('/api/auth/login', {
        username: 'mallory_admin',
        password: 'mallorypass123',
      });
      assert.equal(result.status, 200);
      assert.equal(result.data.user.isAdmin, false);
      assert.equal((await login.get('/api/admin/reports')).status, 403);
      const operator = createClient(server.base);
      assert.equal(
        (await operator.post('/api/auth/login', { username: 'mallory_admin', password: 'operatorpass123' })).status,
        401,
      );
    } finally {
      await server.stop();
    }
  } finally {
    try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
  }
});

test('OAuth link invalidates a squatter password and email is unique', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wthme-oauth-'));
  process.env.DATA_DIR = dataDir;
  try {
    const store = await import('../server/db.js');
    const squatter = await store.createUser({
      username: 'squatter',
      displayName: 'Squatter',
      passwordHash: 'salt:hash',
      email: 'victim@example.com',
      emailVerified: false,
    });
    await store.db.prepare("UPDATE users SET share_token = 'share', tracker_token_hash = 'tracker' WHERE id = ?").run(squatter.id);
    await store.createSession('session-hash', squatter.id, Date.now() + 60_000);

    await assert.rejects(
      async () => await store.createUser({
        username: 'second_claim',
        displayName: 'Second',
        passwordHash: 'salt:hash',
        email: 'VICTIM@example.com',
      }),
      /UNIQUE constraint failed|duplicate key|unique/i,
    );

    const linked = await store.linkOAuth(squatter.id, 'google', 'google-123', 'victim@example.com', null);
    assert.equal(linked.email_verified, 1);
    assert.equal(linked.password_hash, '');
    assert.equal(linked.share_token_hash, null);
    assert.equal(linked.tracker_token_hash, null);
    assert.equal(await store.getUserBySession('session-hash'), undefined);
  } finally {
    try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
  }
});
