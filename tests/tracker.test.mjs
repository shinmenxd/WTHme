import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT } from './helpers.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wthme-tracker-'));
const pwsh = 'powershell.exe';
// PC tracker tests call Windows PowerShell. They are skipped on other systems.
const pcSkip = process.platform === 'win32' ? false : 'PC tracker simulation needs Windows PowerShell';

function runPcTracker(events, extraArgs = [], options = {}) {
  const eventFile = path.join(tmp, `events-${Math.random().toString(36).slice(2)}.json`);
  fs.writeFileSync(eventFile, JSON.stringify(events));
  const configPath = path.join(tmp, 'no-config.json');
  const excludeFile = options.excludeFile ?? path.join(tmp, 'no-exclude.txt');
  const pauseFile = options.pauseFile ?? path.join(tmp, 'no-pause.flag');
  const queueFile = path.join(tmp, 'queue.json');
  const args = [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    path.join(ROOT, 'pc-tracker', 'tracker.ps1'),
    '-SimulateFile',
    eventFile,
    '-DryRun',
    '-ConfigPath',
    configPath,
    '-ExcludeFile',
    excludeFile,
    '-PauseFile',
    pauseFile,
    '-QueueFile',
    queueFile,
    ...extraArgs,
  ];
  const output = execFileSync(pwsh, args, { cwd: ROOT, encoding: 'utf8', timeout: 60_000 });
  const line = output
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean)
    .pop();
  return JSON.parse(line);
}

test('PC tracker classifies GTA 5 as a game and keeps its active time', { skip: pcSkip }, () => {
  // Poll every 2 seconds for 20 seconds on GTA 5 (10 intervals of 2s).
  const events = [];
  for (let at = 0; at <= 20; at += 2) events.push({ at, process: 'GTA5', title: 'Grand Theft Auto V' });
  const result = runPcTracker(events);
  assert.equal(result.entries.length, 1);
  const entry = result.entries[0];
  assert.equal(entry.kind, 'game');
  assert.equal(entry.name, 'GTA 5');
  assert.equal(entry.topic, 'Gaming');
  assert.equal(entry.seconds, 20);
  assert.match(entry.id, /^[0-9a-f-]{8,}$/i);
  assert.ok(!Number.isNaN(Date.parse(entry.startedAt)));
});

test('PC tracker pauses after 2 minutes idle, on pause flag, and skips excluded apps', { skip: pcSkip }, () => {
  const excludeFile = path.join(tmp, 'exclude.txt');
  fs.writeFileSync(excludeFile, '# private apps\nspotify\n');
  const events = [];
  // 0..10s on VS Code (non-game apps pause when idle; mapped games stay active for gamepads).
  for (let at = 0; at <= 10; at += 2) events.push({ at, process: 'code', idleMs: 0 });
  // Idle for 2m+ at 12s and 14s: must not count.
  events.push({ at: 12, process: 'code', idleMs: 125_000 });
  events.push({ at: 14, process: 'code', idleMs: 130_000 });
  // Excluded private app: must not appear at all.
  events.push({ at: 16, process: 'spotify' });
  events.push({ at: 18, process: 'spotify' });
  // Paused flag: must not count.
  events.push({ at: 20, process: 'code', paused: true });
  events.push({ at: 22, process: 'code', paused: true });
  // A different app after a simulated sleep gap (> IdleSeconds) is not counted on wake.
  events.push({ at: 4000, process: 'notepad' });
  events.push({ at: 4002, process: 'notepad' });
  events.push({ at: 4004, process: 'notepad' });
  events.push({ at: 4006, process: 'notepad' });
  const result = runPcTracker(events, ['-ExcludedApps', 'discord'], { excludeFile });
  const vscode = result.entries.filter((item) => item.name === 'VS Code');
  const notepad = result.entries.filter((item) => item.name === 'Notepad');
  assert.equal(vscode.length, 1);
  assert.equal(vscode[0].seconds, 10, 'idle and paused polls must not count');
  assert.equal(notepad.length, 1);
  assert.ok(notepad[0].seconds <= 8, 'the sleep gap must not be counted');
  assert.ok(notepad[0].seconds >= 5, 'the small active time after waking still counts');
  assert.ok(result.entries.every((item) => item.name !== 'spotify'));
});

test('PC tracker pause.flag stops all tracking', { skip: pcSkip }, () => {
  const pauseFile = path.join(tmp, 'pause.flag');
  fs.writeFileSync(pauseFile, 'paused');
  const events = [];
  for (let at = 0; at <= 20; at += 2) events.push({ at, process: 'GTA5' });
  const result = runPcTracker(events, [], { pauseFile });
  assert.deepEqual(result.entries, []);
});

test('PC tracker does not collect window titles unless asked', { skip: pcSkip }, () => {
  const events = [];
  for (let at = 0; at <= 10; at += 2) {
    events.push({ at, process: 'code', title: 'secret-notes.ts - VS Code' });
  }
  const withoutTitles = runPcTracker(events);
  assert.equal(withoutTitles.entries.length, 1);
  assert.equal(withoutTitles.entries[0].kind, 'tool');
  assert.equal(withoutTitles.entries[0].name, 'VS Code');
  assert.equal(withoutTitles.entries[0].topic, 'VS Code');
  assert.ok(!JSON.stringify(withoutTitles).includes('secret-notes'));

  const withTitles = runPcTracker(events, ['-CollectTitles']);
  assert.equal(withTitles.entries[0].topic, 'secret-notes.ts - VS Code');
});

test('PC tracker browser classification with and without titles', { skip: pcSkip }, () => {
  const events = [];
  for (let at = 0; at <= 8; at += 2) {
    events.push({ at, process: 'chrome', title: 'React docs - Google Chrome' });
  }
  const off = runPcTracker(events);
  assert.equal(off.entries[0].kind, 'tool');
  assert.equal(off.entries[0].name, 'Google Chrome');
  assert.equal(off.entries[0].topic, 'Browsing');

  const on = runPcTracker(events, ['-CollectTitles']);
  assert.equal(on.entries[0].kind, 'website');
  assert.equal(on.entries[0].topic, 'React docs');
});

/* --------------------------- browser extension --------------------------- */

const extensionCode = fs.readFileSync(path.join(ROOT, 'tracker-extension', 'background.js'), 'utf8');

function loadExtension({ fetchImpl, tabs = [], idle = 'active', storage = {} } = {}) {
  const listeners = {};
  const local = { ...storage };
  const state = { tabs, idle, fetches: [] };
  const chrome = {
    storage: {
      local: {
        async get(defaults) {
          const out = {};
          for (const [key, value] of Object.entries(defaults)) {
            out[key] = key in local ? local[key] : value;
          }
          return out;
        },
        async set(values) {
          Object.assign(local, values);
        },
      },
    },
    tabs: {
      async query() {
        return state.tabs.length > 0 ? [state.tabs[0]] : [];
      },
      onActivated: { addListener(fn) { listeners.activated = fn; } },
      onUpdated: { addListener(fn) { listeners.updated = fn; } },
    },
    windows: {
      WINDOW_ID_NONE: -1,
      onFocusChanged: { addListener(fn) { listeners.focus = fn; } },
    },
    alarms: {
      async create() {},
      onAlarm: { addListener(fn) { listeners.alarm = fn; } },
    },
    idle: {
      setDetectionInterval() {},
      async queryState() {
        return state.idle;
      },
      onStateChanged: { addListener(fn) { listeners.idleChanged = fn; } },
    },
    runtime: {
      onInstalled: { addListener() {} },
      onStartup: { addListener() {} },
      onMessage: { addListener() {} },
    },
  };
  const sandbox = {
    chrome,
    URL,
    crypto: globalThis.crypto,
    console,
    setTimeout,
    clearTimeout,
    fetch: async (url, init) => {
      state.fetches.push({ url, init, body: JSON.parse(init.body) });
      return fetchImpl ? fetchImpl(url, init) : { ok: true, status: 200, async json() { return { saved: 1, skipped: 0 }; } };
    },
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(extensionCode, sandbox);
  return { api: sandbox.globalThis.__wthme, state, local, listeners };
}

test('extension keeps only the domain and drops paths, query strings and credentials', () => {
  const { api } = loadExtension();
  assert.equal(
    api.siteFromUrl('https://user:pass@www.Example.com:8443/secret/path?token=abc#frag'),
    'example.com',
  );
  assert.equal(api.siteFromUrl('http://sub.domain.co.uk/search?q=private'), 'sub.domain.co.uk');
  assert.equal(api.siteFromUrl('chrome://settings'), null);
  assert.equal(api.siteFromUrl('file:///C:/private/notes.txt'), null);
  assert.equal(api.siteFromUrl('not a url'), null);
});

test('extension counts active time, switches tabs and pauses when idle or unfocused', async () => {
  const tabs = [{ id: 1, url: 'https://www.youtube.com/watch?v=abc123', title: 'Lecture video - YouTube' }];
  const { api, state, local, listeners } = loadExtension({
    tabs,
    fetchImpl: () => Promise.reject(new Error('offline')),
    storage: { token: 'tracker-token-1234567890', serverUrl: 'https://wthme.example.com' },
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  api.reset();
  await api.syncActiveTab();
  const first = api.getActive();
  assert.equal(first.site, 'youtube.com');
  assert.equal(first.title, 'youtube.com', 'titles are off by default');

  // 12 seconds pass.
  first.startedAt = Date.now() - 12_000;
  api.collect();
  const pendingAfter = [...api.getPending().values()];
  assert.equal(pendingAfter.length, 1);
  assert.equal(pendingAfter[0].seconds, 12);
  assert.equal(pendingAfter[0].site, 'youtube.com');
  assert.ok(!JSON.stringify(pendingAfter).includes('abc123'), 'query strings are never stored');

  // Moving to another active tab collects the old one and starts the new one.
  state.tabs[0] = { id: 2, url: 'https://www.khanacademy.org/math/algebra?x=secret', title: 'Algebra | Khan Academy' };
  api.getActive().startedAt = Date.now() - 5000;
  await api.syncActiveTab();
  assert.equal(api.getActive().site, 'khanacademy.org');
  assert.equal(api.getActive().tabId, 2);
  assert.equal([...api.getPending().values()].find((p) => p.site === 'youtube.com').seconds, 17);

  // Idle: tracking pauses and pending time is kept for sending.
  state.idle = 'idle';
  await api.syncActiveTab();
  assert.equal(api.getActive(), null);
  state.idle = 'active';

  // Unfocused window pauses tracking too.
  await api.syncActiveTab();
  assert.ok(api.getActive());
  listeners.focus(-1);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(api.getActive(), null);
  assert.ok(local.wthmePending.length >= 1);
  assert.ok([...api.getPending().values()].some((item) => item.site === 'youtube.com' && item.seconds >= 17));
});

test('extension sends only domain entries, retries offline with the same id, and does not double send', async () => {
  let online = false;
  const fetchImpl = () =>
    online
      ? Promise.resolve({ ok: true, status: 200, async json() { return { saved: 1, skipped: 0 }; } })
      : Promise.reject(new Error('offline'));
  const tabs = [{ id: 1, url: 'https://docs.example.com/private/path?token=xyz', title: 'Private page title' }];
  const { api, state, local } = loadExtension({
    fetchImpl,
    tabs,
    storage: { token: 'tracker-token-1234567890', serverUrl: 'https://wthme.example.com' },
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  api.reset();
  await api.syncActiveTab();
  api.getActive().startedAt = Date.now() - 20_000;

  // Offline: the entry stays in the queue with its id.
  const offlineResult = await api.flush();
  assert.equal(offlineResult.error, true);
  const queued = [...api.getPending().values()];
  assert.equal(queued.length, 1);
  const firstId = queued[0].id;
  assert.ok(firstId);
  assert.equal(local.wthmePending.length, 1);
  assert.equal(local.lastStatus.ok, false);

  // Back online: the same id is sent, so the server can drop duplicates.
  online = true;
  const onlineResult = await api.flush();
  assert.equal(onlineResult.sent, 1);
  assert.equal(api.getPending().size, 0);
  const sentCall = state.fetches[state.fetches.length - 1];
  assert.match(sentCall.url, /\/api\/tracker\/activity$/);
  assert.equal(sentCall.init.headers.Authorization, 'Bearer tracker-token-1234567890');
  assert.equal(sentCall.body.entries.length, 1);
  const sentEntry = sentCall.body.entries[0];
  assert.equal(sentEntry.id, firstId);
  assert.equal(sentEntry.site, 'docs.example.com');
  assert.equal(sentEntry.topic, 'docs.example.com');
  assert.equal(sentEntry.seconds, 20);
  assert.ok(!JSON.stringify(sentCall.body).includes('/private/path'));
  assert.ok(!JSON.stringify(sentCall.body).includes('xyz'));
  assert.ok(!JSON.stringify(sentCall.body).includes('Private page title'));

  // A second flush sends nothing (no duplicates).
  const fetchCount = state.fetches.length;
  const second = await api.flush();
  assert.equal(second.sent, 0);
  assert.equal(state.fetches.length, fetchCount);

  // Domain-only by default; titles only when the user turns them on.
  assert.equal(api.titleFor({ sendTitles: false }, 'docs.example.com', 'Private page title'), 'docs.example.com');
  local.sendTitles = true;
  await api.syncActiveTab();
  assert.equal(api.getActive().title, 'Private page title');
});

test('extension ignores its own Wthme server and passes a quick manual URL extraction check', async () => {
  const { api } = loadExtension();
  assert.equal(await api.isOwnSite('wthme.example.com', 'https://wthme.example.com'), true);
  assert.equal(await api.isOwnSite('example.com', 'https://wthme.example.com'), false);
  assert.equal(await api.isOwnSite('localhost', 'http://127.0.0.1:8787'), true);

  const tabs = [{ id: 1, url: 'https://wthme.example.com/learning', title: 'Wthme' }];
  const { api: api2 } = loadExtension({
    tabs,
    storage: { token: 'tracker-token-1234567890', serverUrl: 'https://wthme.example.com' },
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  api2.reset();
  await api2.syncActiveTab();
  assert.equal(api2.getActive(), null);
});
