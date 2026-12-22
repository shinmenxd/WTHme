import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

export async function startServer(extraEnv = {}) {
  const port = await freePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wthme-test-'));
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      WTHME_PORT: String(port),
      DATA_DIR: dataDir,
      COOKIE_SECURE: '0',
      ALLOWED_ORIGINS: '',
      TRUST_PROXY: '',
      APP_URL: '',
      DEV_MAIL_OUTBOX: '',
      DATABASE_URL: process.env.TEST_DATABASE_URL || '',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (chunk) => {
    logs += chunk;
  });
  child.stderr.on('data', (chunk) => {
    logs += chunk;
  });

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
    if (Date.now() > deadline) {
      child.kill();
      throw new Error(`Server did not start in time: ${logs}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  return {
    base,
    port,
    dataDir,
    dbPath: path.join(dataDir, 'study.db'),
    child,
    logs: () => logs,
    async stop() {
      child.kill();
      await new Promise((resolve) => {
        if (child.exitCode != null) return resolve();
        child.once('exit', resolve);
        setTimeout(() => {
          try {
            child.kill('SIGKILL');
          } catch {
            // Already gone.
          }
          resolve();
        }, 1500);
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      try {
        fs.rmSync(dataDir, { recursive: true, force: true });
      } catch {
        // Temp folder may still be in use on Windows.
      }
    },
  };
}

export function createClient(base) {
  let cookie = '';
  async function request(method, url, body, extraHeaders = {}) {
    const headers = { ...extraHeaders };
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${base}${url}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) {
      const pair = setCookie.split(';')[0];
      cookie = pair && !pair.endsWith('=') ? pair : '';
    }
    const text = await res.text();
    let data;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { status: res.status, data, headers: res.headers };
  }

  const client = {
    request,
    get: (url, headers) => request('GET', url, undefined, headers),
    post: (url, body, headers) => request('POST', url, body ?? {}, headers),
    patch: (url, body, headers) => request('PATCH', url, body ?? {}, headers),
    del: (url, body, headers) => request('DELETE', url, body, headers),
    get cookie() {
      return cookie;
    },
    set cookie(value) {
      cookie = value;
    },
    async register(username, displayName = username, password = 'testpass123') {
      const result = await request('POST', '/api/auth/register', { username, displayName, password });
      if (result.status !== 201) throw new Error(`register failed: ${JSON.stringify(result.data)}`);
      return result.data.user;
    },
  };
  return client;
}

export function wsConnect(base, cookie) {
  const socket = new WebSocket(`${base.replace(/^http/, 'ws')}/ws`, {
    headers: cookie ? { Cookie: cookie } : {},
  });
  const inbox = [];
  const waiters = [];

  socket.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    inbox.push(msg);
    for (let index = waiters.length - 1; index >= 0; index -= 1) {
      if (waiters[index].match(msg)) {
        const waiter = waiters.splice(index, 1)[0];
        clearTimeout(waiter.timer);
        waiter.resolve(msg);
      }
    }
  });

  return {
    socket,
    inbox,
    waitFor(match, timeout = 4000) {
      const fn = typeof match === 'function' ? match : (msg) => msg.type === match;
      const foundIndex = inbox.findIndex(fn);
      if (foundIndex >= 0) {
        const [found] = inbox.splice(foundIndex, 1);
        return Promise.resolve(found);
      }
      return new Promise((resolve, reject) => {
        const entry = {
          match: fn,
          resolve,
          timer: setTimeout(() => {
            const index = waiters.indexOf(entry);
            if (index >= 0) waiters.splice(index, 1);
            reject(
              new Error(
                `Timed out waiting for WS message. Inbox types: ${JSON.stringify(inbox.map((m) => m.type))}`,
              ),
            );
          }, timeout),
        };
        waiters.push(entry);
      });
    },
    send(payload) {
      socket.send(JSON.stringify(payload));
    },
    clear() {
      inbox.length = 0;
    },
    close() {
      socket.close();
    },
    opened() {
      if (socket.readyState === WebSocket.OPEN) return Promise.resolve();
      return new Promise((resolve, reject) => {
        socket.once('open', resolve);
        socket.once('error', reject);
        socket.once('unexpected-response', (_req, res) =>
          reject(new Error(`WS rejected with HTTP ${res.statusCode}`)),
        );
      });
    },
  };
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
