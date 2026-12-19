const { app, dialog } = require('electron');
const { autoUpdater } = require('electron-updater');

let started = false;
let manualCheck = false;

function log(message) {
  console.log(`[updater] ${message}`);
}

async function checkForUpdates(manual = false) {
  if (!app.isPackaged) {
    if (manual) {
      await dialog.showMessageBox({
        type: 'info',
        title: 'Wthme updates',
        message: 'Auto-update works in the installed desktop app.',
        detail: 'This development build does not check GitHub releases.',
      });
    }
    return;
  }

  manualCheck = manual;
  try {
    await autoUpdater.checkForUpdates();
  } catch (error) {
    log(error instanceof Error ? error.message : String(error));
    if (manual) {
      await dialog.showMessageBox({
        type: 'warning',
        title: 'Could not check for updates',
        message: 'Wthme could not reach the update server.',
        detail: 'Check your internet connection and try again later.',
      });
    }
  }
}

function startAutoUpdater() {
  if (started || !app.isPackaged) return;
  started = true;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = {
    info: log,
    warn: log,
    error: log,
    debug: () => {},
  };

  autoUpdater.on('update-available', (info) => {
    log(`Wthme ${info.version} is available; downloading in the background.`);
  });

  autoUpdater.on('update-not-available', async () => {
    if (!manualCheck) return;
    manualCheck = false;
    await dialog.showMessageBox({
      type: 'info',
      title: 'Wthme is up to date',
      message: `You are using Wthme ${app.getVersion()}.`,
    });
  });

  autoUpdater.on('update-downloaded', async (info) => {
    const { response } = await dialog.showMessageBox({
      type: 'info',
      title: 'Update ready',
      message: `Wthme ${info.version} has been downloaded.`,
      detail: 'Restart now to install it, or keep studying and it will install when you quit Wthme.',
      buttons: ['Restart now', 'Later'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) autoUpdater.quitAndInstall();
  });

  autoUpdater.on('error', (error) => {
    log(error instanceof Error ? error.message : String(error));
  });

  setTimeout(() => void checkForUpdates(false), 10_000);
  setInterval(() => void checkForUpdates(false), 6 * 60 * 60 * 1000);
}

module.exports = { checkForUpdates, startAutoUpdater };
