import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createClient, startServer } from './helpers.mjs';

function codeFromMail(messages) {
  const message = [...messages].reverse().find((item) => item.subject.includes('Confirm this action'));
  assert.ok(message, 'confirmation mail missing');
  const match = /confirmation code is: ([A-Z0-9]+)/.exec(message.text);
  assert.ok(match, message.text);
  return match[1];
}

async function makeOAuthOnly(dbPath, username, email) {
  const db = new DatabaseSync(dbPath);
  await db.prepare(
    "UPDATE users SET password_hash = '', password_set_at = NULL, email = ?, email_verified = 1, email_verified_at = ?, google_id = ? WHERE username = ?",
  ).run(email, Date.now(), `google-${username}`, username);
  db.close();
}

test('OAuth-only account: session alone cannot set first password or delete account', async () => {
  const server = await startServer({ DEV_MAIL_OUTBOX: '1' });
  try {
    const alice = createClient(server.base);
    await alice.register('oauth_alice', 'Alice');
    await makeOAuthOnly(server.dbPath, 'oauth_alice', 'alice@example.com');
    assert.equal((await alice.get('/api/auth/me')).data.user.hasPassword, false);

    // The original exploit: set a password with only the session.
    const blocked = await alice.post('/api/account/password', { newPassword: 'attackerpass123' });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.data.code, 'confirmation_required');
    assert.equal((await alice.get('/api/auth/me')).data.user.hasPassword, false);
    const attacker = createClient(server.base);
    assert.equal(
      (await attacker.post('/api/auth/login', { username: 'oauth_alice', password: 'attackerpass123' })).status,
      401,
    );

    // Wrong code does not work; the emailed code does.
    const wrong = await alice.post('/api/account/password', {
      newPassword: 'attackerpass123',
      confirmationCode: 'WRONGCOD',
    });
    assert.equal(wrong.status, 403);
    let mail = await alice.get('/api/dev/mail');
    const code = codeFromMail(mail.data.messages);
    const set = await alice.post('/api/account/password', {
      newPassword: 'alicechosen123',
      confirmationCode: code,
    });
    assert.equal(set.status, 200, JSON.stringify(set.data));
    assert.equal(
      (await attacker.post('/api/auth/login', { username: 'oauth_alice', password: 'alicechosen123' })).status,
      200,
    );
    // The code is single-use.
    const bob = createClient(server.base);
    await bob.register('oauth_bob', 'Bob');
    await makeOAuthOnly(server.dbPath, 'oauth_bob', 'bob@example.com');

    const blockedDelete = await bob.del('/api/account', { confirmation: 'oauth_bob' });
    assert.equal(blockedDelete.status, 403);
    assert.equal(blockedDelete.data.code, 'confirmation_required');
    assert.equal((await bob.get('/api/auth/me')).status, 200, 'account must survive session-only delete');

    mail = await bob.get('/api/dev/mail');
    const deleteCode = codeFromMail(mail.data.messages);
    assert.notEqual(deleteCode, code);
    const deleted = await bob.del('/api/account', {
      confirmation: 'oauth_bob',
      confirmationCode: deleteCode,
    });
    assert.equal(deleted.status, 200, JSON.stringify(deleted.data));
    assert.equal((await bob.get('/api/auth/me')).status, 401);
  } finally {
    await server.stop();
  }
});

test('verify and invite links do not fire on page load, only on explicit confirm', async () => {
  const server = await startServer({ DEV_MAIL_OUTBOX: '1' });
  try {
    const alice = createClient(server.base);
    const registered = await alice.post('/api/auth/register', {
      username: 'verify_alice',
      displayName: 'Alice',
      password: 'testpass123',
      email: 'verifyalice@example.com',
    });
    assert.equal(registered.status, 201);
    const mail = await alice.get('/api/dev/mail');
    const verifyMessage = mail.data.messages.find((item) => item.text.includes('verifyEmail='));
    const token = /verifyEmail=([^\s]+)/.exec(verifyMessage.text)[1];

    // Opening the link (what a mail scanner or tricked owner does) must
    // not verify anything by itself.
    await fetch(`${server.base}/?verifyEmail=${encodeURIComponent(token)}`);
    await fetch(`${server.base}/api/auth/verify-email?token=${encodeURIComponent(token)}`);
    assert.equal((await alice.get('/api/auth/me')).data.user.emailVerified, false);

    // The explicit confirmation POST does.
    assert.equal((await alice.post('/api/auth/verify-email', { token })).status, 200);
    assert.equal((await alice.get('/api/auth/me')).data.user.emailVerified, true);

    // Invite links likewise: viewing joins nothing, accepting does.
    const room = await alice.post('/api/rooms', { name: 'Confirm Club', visibility: 'private' });
    const roomId = room.data.room.id;
    const invite = await alice.post(`/api/rooms/${roomId}/invites`, { expiresInHours: 1 });
    const bob = createClient(server.base);
    await bob.register('invite_bob', 'Bob');
    await fetch(`${server.base}/invite/${invite.data.token}`, { headers: { Cookie: bob.cookie } });
    assert.notEqual((await bob.get(`/api/rooms/${roomId}`)).status, 200, 'viewing invite must not join');
    assert.equal((await bob.post(`/api/invites/${invite.data.token}/accept`, {})).status, 200);
    assert.equal((await bob.get(`/api/rooms/${roomId}`)).status, 200);
  } finally {
    await server.stop();
  }
});

test('OAuth link wipes a squatter password even after the verify link was clicked', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wthme-squat-'));
  process.env.DATA_DIR = dataDir;
  try {
    const store = await import('../server/db.js');
    const squatter = await store.createUser({
      username: 'squatter2',
      displayName: 'Squatter',
      passwordHash: 'salt:hash',
      email: 'victim2@example.com',
      emailVerified: false,
    });
    // Victim is tricked into verifying the squatter's claim.
    const tokenHash = crypto.createHash('sha256').update('verify-token').digest('hex');
    await store.setEmailWithVerificationToken(squatter.id, 'victim2@example.com', tokenHash, Date.now() + 60_000);
    assert.ok(await store.verifyEmailToken(tokenHash));
    await store.createSession('squatter-session', squatter.id, Date.now() + 60_000);

    const linked = await store.linkOAuth(squatter.id, 'google', 'google-victim2', 'victim2@example.com', null);
    assert.equal(linked.email_verified, 1);
    assert.equal(linked.password_hash, '', 'pre-verification password must not survive the link');
    assert.equal(await store.getUserBySession('squatter-session'), undefined, 'squatter session must die');

    // A password the owner sets after verification is theirs and stays.
    const owner = await store.createUser({
      username: 'real_owner',
      displayName: 'Owner',
      passwordHash: 'salt:hash',
      email: 'owner@example.com',
      emailVerified: false,
    });
    const ownerTokenHash = crypto.createHash('sha256').update('owner-token').digest('hex');
    await store.setEmailWithVerificationToken(owner.id, 'owner@example.com', ownerTokenHash, Date.now() + 60_000);
    assert.ok(await store.verifyEmailToken(ownerTokenHash));
    await store.updatePasswordHash(owner.id, 'newsalt:newhash');
    const ownerLinked = await store.linkOAuth(owner.id, 'google', 'google-owner', 'owner@example.com', null);
    assert.equal(ownerLinked.password_hash, 'newsalt:newhash');
  } finally {
    try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
  }
});
