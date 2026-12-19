const serverInput = document.getElementById('serverUrl');
const tokenInput = document.getElementById('token');
const titlesInput = document.getElementById('sendTitles');
const statusEl = document.getElementById('status');
const saveButton = document.getElementById('save');

function showStatus(ok, text) {
  statusEl.textContent = text;
  statusEl.className = ok ? 'ok' : 'bad';
}

async function load() {
  const stored = await chrome.storage.local.get({
    serverUrl: 'http://127.0.0.1:8787',
    token: '',
    sendTitles: false,
    lastStatus: null,
  });
  serverInput.value = stored.serverUrl;
  tokenInput.value = stored.token;
  titlesInput.checked = stored.sendTitles === true;
  if (stored.lastStatus) {
    showStatus(Boolean(stored.lastStatus.ok), stored.lastStatus.message || '');
  }
}

saveButton.addEventListener('click', async () => {
  const serverUrl = serverInput.value.trim().replace(/\/+$/, '') || 'http://127.0.0.1:8787';
  const token = tokenInput.value.trim();
  if (!/^https?:\/\//i.test(serverUrl)) {
    showStatus(false, 'The address must start with http:// or https://');
    return;
  }
  if (token.length < 16) {
    showStatus(false, 'Paste the full tracker token from the Learning page.');
    return;
  }
  const sendTitles = Boolean(titlesInput.checked);
  await chrome.storage.local.set({ serverUrl, token, sendTitles });
  try {
    await chrome.runtime.sendMessage({ type: 'wthme.settings' });
  } catch {
    // The background worker picks the new settings up on its next tick anyway.
  }
  showStatus(true, 'Saved. Website time will be sent every 30 seconds.');
});

document.addEventListener('DOMContentLoaded', () => {
  void load();
});
