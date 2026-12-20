// Wthme Tracker: counts the time you spend on each website in your active tab
// and sends it to your Wthme learning log.
//
// Privacy:
// - Only the site domain is sent by default. URLs, paths, query strings, form
//   data, and page content are never read or sent.
// - Page titles are optional ("Include page titles" in the popup, off by default).
// - Time is only counted while the browser window is focused and you are active.

const DEFAULT_SERVER = 'http://127.0.0.1:8787';
const FLUSH_MINUTES = 0.5;
const MAX_SEGMENT_SECONDS = 10 * 60;
const MAX_PENDING_ENTRIES = 60;
const PENDING_KEY = 'wthmePending';

/** Active segment: { tabId, site, title, startedAt } */
let active = null;
/** Pending entries: Map<id, { id, site, title, seconds, startedAt }> */
let pending = new Map();
let pendingLoaded = false;
let flushInFlight = false;

async function getSettings() {
  const stored = await chrome.storage.local.get({
    serverUrl: DEFAULT_SERVER,
    token: '',
    sendTitles: false,
  });
  return {
    serverUrl: String(stored.serverUrl || DEFAULT_SERVER).replace(/\/+$/, ''),
    token: String(stored.token || ''),
    sendTitles: stored.sendTitles === true,
  };
}

function newId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `ext-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

async function setStatus(status) {
  await chrome.storage.local.set({ lastStatus: status, currentSite: active ? active.site : null });
}

async function loadPending() {
  if (pendingLoaded) return;
  pendingLoaded = true;
  try {
    const stored = await chrome.storage.local.get({ [PENDING_KEY]: [] });
    const list = Array.isArray(stored[PENDING_KEY]) ? stored[PENDING_KEY] : [];
    for (const item of list) {
      if (!item || typeof item.site !== 'string' || !item.id) continue;
      pending.set(item.id, {
        id: item.id,
        site: item.site,
        title: typeof item.title === 'string' && item.title ? item.title : item.site,
        seconds: Number(item.seconds) || 0,
        startedAt: item.startedAt || new Date().toISOString(),
      });
    }
  } catch {
    // A broken queue must never stop tracking.
  }
}

async function savePending() {
  try {
    // Drop the oldest entries when the offline queue is full.
    if (pending.size > MAX_PENDING_ENTRIES) {
      const sorted = [...pending.values()].sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
      for (const item of sorted.slice(0, pending.size - MAX_PENDING_ENTRIES)) pending.delete(item.id);
    }
    await chrome.storage.local.set({ [PENDING_KEY]: [...pending.values()] });
  } catch {
    // Private browsing can block storage; the in-memory queue still works.
  }
}

/** Only the domain is taken from a URL. No path, query, or fragment. */
function siteFromUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (!host) return null;
    return host;
  } catch {
    return null;
  }
}

async function isOwnSite(host, serverUrl) {
  try {
    const server = new URL(serverUrl);
    const local = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
    if (local.has(server.hostname) && local.has(host)) return true;
    return server.hostname.toLowerCase() === host;
  } catch {
    return false;
  }
}

function addPending(seconds) {
  if (!active || seconds <= 0) return;
  const title = active.title || active.site;
  for (const item of pending.values()) {
    if (item.site === active.site && item.title === title) {
      item.seconds = Math.min(6 * 60 * 60, item.seconds + seconds);
      return;
    }
  }
  const entry = {
    id: newId(),
    site: active.site,
    title,
    seconds: Math.min(6 * 60 * 60, seconds),
    startedAt: new Date().toISOString(),
  };
  pending.set(entry.id, entry);
}

function collect(now = Date.now()) {
  if (!active) return;
  const elapsed = Math.round((now - active.startedAt) / 1000);
  if (elapsed > 0) {
    addPending(Math.min(elapsed, MAX_SEGMENT_SECONDS));
    active.startedAt = now;
  }
}

function titleFor(settings, site, tabTitle) {
  if (!settings.sendTitles) return site;
  return String(tabTitle || site).trim().slice(0, 120) || site;
}

async function statusNow() {
  if (!active) return { site: null, title: null };
  return { site: active.site, title: active.title };
}

async function pauseTracking() {
  collect();
  active = null;
  await setStatus(await statusNow());
}

async function switchTo(tab, settings) {
  collect();
  if (!tab || tab.id == null || !tab.url) {
    active = null;
    await setStatus(await statusNow());
    return;
  }
  const site = siteFromUrl(tab.url);
  if (!site || (await isOwnSite(site, settings.serverUrl))) {
    active = null;
    await setStatus(await statusNow());
    return;
  }
  active = {
    tabId: tab.id,
    site,
    title: titleFor(settings, site, tab.title),
    startedAt: Date.now(),
  };
  await setStatus(await statusNow());
}

async function getActiveTab() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return tab || null;
  } catch {
    return null;
  }
}

async function isUserIdle() {
  try {
    if (!chrome.idle || typeof chrome.idle.queryState !== 'function') return false;
    const state = await chrome.idle.queryState(60);
    return state !== 'active';
  } catch {
    return false;
  }
}

async function syncActiveTab() {
  await loadPending();
  const settings = await getSettings();
  if (await isUserIdle()) {
    if (active) await pauseTracking();
    return;
  }
  const tab = await getActiveTab();
  if (active && tab && tab.id === active.tabId && siteFromUrl(tab.url || '') === active.site) {
    // Same site is still open. Update the title only when titles are allowed.
    const title = titleFor(settings, active.site, tab.title);
    if (title && title !== active.title) {
      collect();
      active.title = title;
    }
    return;
  }
  await switchTo(tab, settings);
}

async function flush() {
  // Alarm, focus, and idle events can all fire together; one send at a time
  // keeps the same entries from being posted twice.
  if (flushInFlight) return { sent: 0, saved: 0 };
  flushInFlight = true;
  try {
    return await flushOnce();
  } finally {
    flushInFlight = false;
  }
}

async function flushOnce() {
  await loadPending();
  collect();
  const settings = await getSettings();
  if (pending.size === 0) return { sent: 0, saved: 0 };
  await savePending();

  if (!settings.token) {
    await chrome.storage.local.set({
      lastStatus: {
        ok: false,
        at: new Date().toISOString(),
        message: 'Add your tracker token in the popup. Time is kept until then.',
      },
    });
    return { sent: 0, saved: 0 };
  }

  // Snapshot ready entries with their ids. Retries reuse the same ids so the
  // server can drop duplicates.
  const snapshot = [...pending.values()]
    .filter((item) => item.seconds >= 5)
    .map((item) => ({
      id: item.id,
      sentSeconds: Math.round(item.seconds),
      startedAt: item.startedAt,
      entry: {
        id: item.id,
        site: item.site,
        topic: item.title || item.site,
        seconds: Math.round(item.seconds),
        startedAt: item.startedAt,
      },
    }));
  if (snapshot.length === 0) return { sent: 0, saved: 0 };

  // Give up after 15s instead of hanging on a dead server. AbortController
  // is guarded for the test sandbox, which does not provide it.
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timeout = controller ? setTimeout(() => controller.abort(), 15000) : null;
  try {
    const response = await fetch(`${settings.serverUrl}/api/tracker/activity`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.token}`,
      },
      body: JSON.stringify({ entries: snapshot.map((item) => item.entry) }),
      signal: controller ? controller.signal : undefined,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.error || `Server said ${response.status}`);
    // A captive portal or wrong address can answer 200 with an HTML page.
    // Only a reply with a numeric "saved" count acknowledges the entries.
    if (typeof data?.saved !== 'number' || !Number.isFinite(data.saved)) {
      throw new Error('Unexpected reply from the server (no saved count); check the Wthme address');
    }

    if (data.autoTracking === false) {
      // Consent is off: the server dropped these entries on purpose, so
      // they are deleted here too, but the status must say time is not
      // being recorded instead of reporting a successful send.
      for (const sent of snapshot) pending.delete(sent.id);
      await savePending();
      await chrome.storage.local.set({
        lastStatus: {
          ok: false,
          at: new Date().toISOString(),
          message:
            'Auto-tracking is off in Wthme, so this time is not recorded. Allow auto-tracking on the Learning page to record again.',
        },
      });
      return { sent: snapshot.length, saved: 0, autoTracking: false };
    }

    for (const sent of snapshot) {
      const current = pending.get(sent.id);
      if (!current) continue;
      const leftover = current.seconds - sent.sentSeconds;
      if (leftover >= 1) {
        // Time was added while the request was in flight. Keep it with a new id.
        pending.delete(sent.id);
        const next = {
          id: newId(),
          site: current.site,
          title: current.title,
          seconds: leftover,
          startedAt: current.startedAt,
        };
        pending.set(next.id, next);
      } else {
        pending.delete(sent.id);
      }
    }
    await savePending();
    await chrome.storage.local.set({
      lastStatus: {
        ok: true,
        at: new Date().toISOString(),
        message: `Sent ${snapshot.length} ${snapshot.length === 1 ? 'entry' : 'entries'} (${data.saved ?? snapshot.length} saved).`,
      },
    });
    return { sent: snapshot.length, saved: data.saved ?? snapshot.length };
  } catch (error) {
    // Keep the same entries (and ids) for the next try. Offline time is not lost.
    await savePending();
    await chrome.storage.local.set({
      lastStatus: {
        ok: false,
        at: new Date().toISOString(),
        message: `Could not send: ${error?.name === 'AbortError' ? 'server did not reply in time' : error?.message || 'server not reachable'}. Will retry.`,
      },
    });
    return { sent: 0, saved: 0, error: true };
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

async function ensureAlarm() {
  try {
    await chrome.alarms.create('wthme-tick', { periodInMinutes: FLUSH_MINUTES });
  } catch {
    // The alarm may already exist with the same settings.
  }
  try {
    chrome.idle?.setDetectionInterval?.(60);
  } catch {
    // Older browsers may not support this.
  }
}

const hasChromeEvents = typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onInstalled;

if (hasChromeEvents) {
  chrome.runtime.onInstalled.addListener(() => {
    void ensureAlarm();
  });

  chrome.runtime.onStartup.addListener(() => {
    void ensureAlarm();
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (message && message.type === 'wthme.settings') {
      void syncActiveTab();
    }
  });

  chrome.tabs?.onActivated?.addListener(() => {
    void syncActiveTab();
  });

  chrome.tabs?.onUpdated?.addListener((tabId, changeInfo) => {
    if (!changeInfo.url && changeInfo.status !== 'complete' && changeInfo.title == null) return;
    if (!active || tabId === active.tabId) void syncActiveTab();
  });

  chrome.windows?.onFocusChanged?.addListener((windowId) => {
    if (windowId === chrome.windows.WINDOW_ID_NONE) {
      void pauseTracking().then(flush);
      return;
    }
    void syncActiveTab();
  });

  chrome.alarms?.onAlarm?.addListener((alarm) => {
    if (alarm.name !== 'wthme-tick') return;
    void syncActiveTab().then(flush);
  });

  chrome.idle?.onStateChanged?.addListener((state) => {
    if (state === 'active') {
      void syncActiveTab();
    } else {
      void pauseTracking().then(flush);
    }
  });

  void ensureAlarm();
  void syncActiveTab();
}

// Hooks for automated tests. Not used by the browser extension itself.
globalThis.__wthme = {
  getSettings,
  setStatus,
  loadPending,
  savePending,
  siteFromUrl,
  isOwnSite,
  addPending,
  collect,
  switchTo,
  statusNow,
  pauseTracking,
  syncActiveTab,
  flush,
  ensureAlarm,
  isUserIdle,
  titleFor,
  getActive: () => active,
  setActive: (value) => {
    active = value;
  },
  getPending: () => pending,
  reset() {
    active = null;
    pending = new Map();
    pendingLoaded = false;
    flushInFlight = false;
  },
};
