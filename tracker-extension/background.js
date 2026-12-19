// Wthme Tracker: counts the time you spend on each website in your active tab
// and sends it to your Wthme learning log. It never reads page content.

const DEFAULT_SERVER = 'http://127.0.0.1:8787';
const FLUSH_MINUTES = 0.5;
const MAX_SEGMENT_SECONDS = 10 * 60;

/** Active segment: { tabId, site, title, startedAt } */
let active = null;
/** Pending seconds: Map<"site\u0000title", { site, title, seconds, startedAt }> */
const pending = new Map();

async function getSettings() {
  const stored = await chrome.storage.local.get({ serverUrl: DEFAULT_SERVER, token: '' });
  return {
    serverUrl: String(stored.serverUrl || DEFAULT_SERVER).replace(/\/+$/, ''),
    token: String(stored.token || ''),
  };
}

async function setStatus(status) {
  await chrome.storage.local.set({ lastStatus: status, currentSite: active ? active.site : null });
}

function siteFromUrl(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    let host = parsed.hostname.toLowerCase().replace(/^www\./, '');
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
  const key = `${active.site}\u0000${active.title}`;
  const current = pending.get(key) || {
    site: active.site,
    title: active.title,
    seconds: 0,
    startedAt: new Date().toISOString(),
  };
  current.seconds = Math.min(6 * 60 * 60, current.seconds + seconds);
  pending.set(key, current);
}

function collect(now = Date.now()) {
  if (!active) return;
  const elapsed = Math.round((now - active.startedAt) / 1000);
  if (elapsed > 0) {
    addPending(Math.min(elapsed, MAX_SEGMENT_SECONDS));
    active.startedAt = now;
  }
}

async function switchTo(tab, settings) {
  collect();
  if (!tab || tab.id == null || !tab.url) {
    active = null;
    return;
  }
  const site = siteFromUrl(tab.url);
  if (!site || (await isOwnSite(site, settings.serverUrl))) {
    active = null;
    await setStatus(await statusNow());
    return;
  }
  const title = String(tab.title || site).trim().slice(0, 120) || site;
  active = { tabId: tab.id, site, title, startedAt: Date.now() };
  await setStatus(await statusNow());
}

async function statusNow() {
  if (!active) return { site: null, title: null };
  return { site: active.site, title: active.title };
}

async function getActiveTab() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return tab || null;
  } catch {
    return null;
  }
}

async function syncActiveTab() {
  const settings = await getSettings();
  const tab = await getActiveTab();
  if (
    active &&
    tab &&
    tab.id === active.tabId &&
    siteFromUrl(tab.url || '') === active.site
  ) {
    // Same site is still open; just update the page title for a better topic.
    const title = String(tab.title || active.title).trim().slice(0, 120) || active.title;
    if (title && title !== active.title) {
      collect();
      active.title = title;
    }
    return;
  }
  await switchTo(tab, settings);
}

async function flush() {
  collect();
  const settings = await getSettings();
  if (!settings.token) {
    pending.clear();
    await chrome.storage.local.set({
      lastStatus: { ok: false, at: new Date().toISOString(), message: 'Add your tracker token in the popup.' },
    });
    return;
  }
  if (pending.size === 0) return;

  const entries = [...pending.values()]
    .filter((item) => item.seconds >= 5)
    .map((item) => ({
      site: item.site,
      topic: item.title,
      seconds: Math.round(item.seconds),
      startedAt: item.startedAt,
    }));
  if (entries.length === 0) {
    pending.clear();
    return;
  }

  try {
    const response = await fetch(`${settings.serverUrl}/api/tracker/activity`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.token}`,
      },
      body: JSON.stringify({ entries }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.error || `Server said ${response.status}`);
    pending.clear();
    await chrome.storage.local.set({
      lastStatus: {
        ok: true,
        at: new Date().toISOString(),
        message: `Sent ${entries.length} ${entries.length === 1 ? 'entry' : 'entries'} (${data.saved ?? entries.length} saved).`,
      },
    });
  } catch (error) {
    // Keep the pending time and try again on the next tick.
    for (const entry of entries) {
      if (pending.size > 60) break;
      const key = `${entry.site}\u0000${entry.topic}`;
      if (!pending.has(key)) {
        pending.set(key, {
          site: entry.site,
          title: entry.topic,
          seconds: entry.seconds,
          startedAt: entry.startedAt,
        });
      }
    }
    await chrome.storage.local.set({
      lastStatus: {
        ok: false,
        at: new Date().toISOString(),
        message: `Could not send: ${error?.message || 'server not reachable'}. Will retry.`,
      },
    });
  }
}

async function ensureAlarm() {
  try {
    await chrome.alarms.create('wthme-tick', { periodInMinutes: FLUSH_MINUTES });
  } catch {
    // The alarm may already exist with the same settings.
  }
}

chrome.runtime.onInstalled.addListener(() => {
  void ensureAlarm();
});

chrome.runtime.onStartup.addListener(() => {
  void ensureAlarm();
});

chrome.tabs.onActivated.addListener(() => {
  void syncActiveTab();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (!changeInfo.url && changeInfo.status !== 'complete' && changeInfo.title == null) return;
  if (active && tabId === active.tabId) {
    void syncActiveTab();
  } else if (!active) {
    void syncActiveTab();
  }
});

chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) {
    collect();
    active = null;
    void setStatus({ site: null, title: null });
    void flush();
    return;
  }
  void syncActiveTab();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== 'wthme-tick') return;
  void syncActiveTab().then(flush);
});

chrome.idle?.onStateChanged?.addListener((state) => {
  if (state === 'active') {
    void syncActiveTab();
  } else {
    collect();
    active = null;
    void flush();
  }
});

void ensureAlarm();
void syncActiveTab();
