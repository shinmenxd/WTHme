const modeInput = document.getElementById('mode');
const serverInput = document.getElementById('serverUrl');
const saveButton = document.getElementById('save');
const errorBox = document.getElementById('error');

function syncDisabled() {
  serverInput.disabled = modeInput.value !== 'hosted';
}

modeInput.addEventListener('change', syncDisabled);

saveButton.addEventListener('click', async () => {
  errorBox.textContent = '';
  saveButton.disabled = true;
  try {
    await window.wthmeDesktop.saveSettings({
      mode: modeInput.value,
      serverUrl: serverInput.value.trim(),
    });
  } catch (error) {
    errorBox.textContent = error instanceof Error ? error.message : 'Could not save those settings.';
    saveButton.disabled = false;
  }
});

window.wthmeDesktop
  .getSettings()
  .then((settings) => {
    modeInput.value = settings.mode;
    serverInput.value = settings.serverUrl || '';
    syncDisabled();
  })
  .catch(() => syncDisabled());
