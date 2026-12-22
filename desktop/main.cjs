const { app, BrowserWindow, Menu, Tray, clipboard, desktopCapturer, dialog, ipcMain, nativeImage, session, shell } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { checkForUpdates, startAutoUpdater } = require('./updater.cjs');

let mainWindow = null;
let settingsWindow = null;
let tray = null;
let isQuitting = false;
let serverProcess = null;
let currentUrl = '';

function settingsPath() {
  return path.join(app.getPath('userData'), 'desktop-settings.json');
}

function readSettings() {
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
    if (parsed && (parsed.mode === 'local' || parsed.mode === 'hosted')) {
      return {
        mode: parsed.mode,
        serverUrl: typeof parsed.serverUrl === 'string' ? parsed.serverUrl : '',
      };
    }
  } catch {
    // First run: local mode is the default.
  }
  return { mode: 'local', serverUrl: '' };
}

function writeSettings(settings) {
  fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
  fs.writeFileSync(settingsPath(), `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
}

function cleanHostedUrl(value) {
  const url = new URL(String(value || '').trim());
  const isLocal = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocal)) {
    throw new Error('Use an https:// Wthme address, or http:// only for localhost.');
  }
  url.pathname = url.pathname.replace(/\/+$/, '');
  url.search = '';
  url.hash = '';
  return url.toString().replace(/\/$/, '');
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => resolve(address.port));
    });
  });
}

function waitForHealth(url, timeoutMs = 30000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const request = http.get(`${url}/api/health`, (response) => {
        response.resume();
        if (response.statusCode === 200) {
          resolve();
          return;
        }
        retry();
      });
      request.once('error', retry);
      request.setTimeout(1500, () => request.destroy());
    };
    const retry = () => {
      if (serverProcess && serverProcess.exitCode !== null) {
        reject(new Error('The local Wthme server stopped before it was ready.'));
        return;
      }
      if (Date.now() - started > timeoutMs) {
        reject(new Error('The local Wthme server did not start in time.'));
        return;
      }
      setTimeout(check, 250);
    };
    check();
  });
}

async function startLocalServer() {
  if (serverProcess && serverProcess.exitCode === null) return currentUrl;

  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const dataDir = path.join(app.getPath('userData'), 'data');
  const logDir = path.join(app.getPath('userData'), 'logs');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(logDir, { recursive: true });
  const logStream = fs.createWriteStream(path.join(logDir, 'server.log'), { flags: 'a' });

  const appPath = app.getAppPath();
  serverProcess = spawn(process.execPath, [path.join(appPath, 'server', 'index.js')], {
    cwd: app.isPackaged ? process.resourcesPath : appPath,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      WTHME_PORT: String(port),
      DATA_DIR: dataDir,
      APP_URL: url,
      COOKIE_SECURE: '0',
      TRUST_PROXY: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  serverProcess.stdout.pipe(logStream);
  serverProcess.stderr.pipe(logStream);
  serverProcess.once('error', (error) => {
    logStream.write(`Could not start local server: ${error.message}\n`);
  });
  serverProcess.once('exit', (code) => {
    logStream.end();
    if (code && mainWindow && !mainWindow.isDestroyed()) {
      dialog.showErrorBox(
        'Wthme server stopped',
        `The local server stopped with code ${code}. Logs are in ${path.join(logDir, 'server.log')}`,
      );
    }
    serverProcess = null;
  });

  await waitForHealth(url);
  currentUrl = url;
  return url;
}

function stopLocalServer() {
  if (serverProcess && serverProcess.exitCode === null) {
    serverProcess.kill();
  }
  serverProcess = null;
}

async function targetUrl() {
  const settings = readSettings();
  if (settings.mode === 'hosted' && settings.serverUrl) {
    stopLocalServer();
    currentUrl = cleanHostedUrl(settings.serverUrl);
    return currentUrl;
  }
  return startLocalServer();
}

function isAllowedNavigation(url) {
  try {
    return new URL(url).origin === new URL(currentUrl).origin;
  } catch {
    return false;
  }
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 620,
    title: 'Wthme',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    backgroundColor: '#f3ead9',
    webPreferences: {
      // No preload here on purpose: the settings IPC bridge must never be
      // exposed to the loaded origin (local or hosted server). Only the
      // local settings page below gets it.
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Timers, chimes and presence must keep running from the tray.
      backgroundThrottling: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedNavigation(url)) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    }
  });
  mainWindow.webContents.session.setPermissionRequestHandler((webContents, permission, callback) => {
    const url = webContents.getURL();
    callback(permission === 'media' && isAllowedNavigation(url));
  });
  mainWindow.on('close', (event) => {
    if (!isQuitting && tray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  return mainWindow;
}

function openSettings() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.focus();
    return;
  }
  settingsWindow = new BrowserWindow({
    width: 520,
    height: 470,
    parent: mainWindow || undefined,
    modal: Boolean(mainWindow),
    resizable: false,
    title: 'Wthme server settings',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  settingsWindow.removeMenu();
  void settingsWindow.loadFile(path.join(__dirname, 'settings.html'));
  settingsWindow.on('closed', () => {
    settingsWindow = null;
  });
}

function trackersFolder() {
  if (app.isPackaged) return path.join(process.resourcesPath, 'trackers');
  return path.resolve(__dirname, '..');
}

function showMainWindow() {
  if (!app.isReady()) {
    // A second instance can arrive before startup finishes; show the
    // window once the app is ready instead of dropping the request.
    void app.whenReady().then(() => showMainWindow());
    return;
  }
  if (!mainWindow || mainWindow.isDestroyed()) {
    loadApp().catch((error) => {
      dialog.showErrorBox('Could not start Wthme', error instanceof Error ? error.message : String(error));
      openSettings();
    });
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

/**
 * Closing the window keeps Wthme running in the tray so timers, presence
 * and the local server stay alive. Quit from the tray menu (or Cmd/Ctrl+Q)
 * to really exit. If the platform has no tray, closing quits as before.
 */
function createTray() {
  try {
    const icon = nativeImage.createFromPath(path.join(__dirname, 'assets', 'icon.png'));
    // A missing/corrupt icon file yields an empty image rather than
    // throwing. Treat that as "no tray": otherwise closing the window
    // would hide it with no visible way back.
    if (icon.isEmpty()) {
      tray = null;
      return;
    }
    const trayIcon = icon.resize({ width: 16, height: 16 });
    if (trayIcon.isEmpty()) {
      tray = null;
      return;
    }
    try {
      // 32px @2x representation so the tray icon stays sharp on
      // retina / scaled displays.
      trayIcon.addRepresentation({
        scaleFactor: 2,
        width: 32,
        height: 32,
        buffer: icon.resize({ width: 32, height: 32 }).toPNG(),
      });
    } catch {
      // The 16px icon alone is fine where representations unsupported.
    }
    tray = new Tray(trayIcon);
  } catch {
    tray = null;
    return;
  }
  tray.setToolTip('Wthme — timers keep running');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Wthme', click: showMainWindow },
      { label: 'Server settings…', click: openSettings },
      { type: 'separator' },
      {
        label: 'Quit Wthme',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]),
  );
  tray.on('click', showMainWindow);
}

function buildMenu() {
  const template = [
    ...(process.platform === 'darwin'
      ? [{ role: 'appMenu' }]
      : []),
    {
      label: 'Wthme',
      submenu: [
        { label: 'Check for updates…', click: () => void checkForUpdates(true) },
        { label: 'Server settings…', click: openSettings },
        {
          label: 'Copy Wthme address',
          click: () => {
            if (currentUrl) clipboard.writeText(currentUrl);
          },
        },
        {
          label: 'Open data folder',
          click: () => void shell.openPath(path.join(app.getPath('userData'), 'data')),
        },
        {
          label: 'Open tracker helpers',
          click: () => void shell.openPath(trackersFolder()),
        },
        // On macOS the app menu above already provides Quit.
        ...(process.platform === 'darwin' ? [] : [{ type: 'separator' }, { role: 'quit' }]),
      ],
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

let loadAppPromise = null;
let loadAppSettingsKey = null;

/**
 * Load (or reload) the app in the main window. Concurrent calls with
 * the same settings join the in-flight load instead of racing two
 * navigations / two local servers; a call after the settings changed
 * queues one fresh load once the current one settles.
 */
function loadApp() {
  const settingsKey = JSON.stringify(readSettings());
  if (loadAppPromise) {
    if (loadAppSettingsKey === settingsKey) return loadAppPromise;
    return loadAppPromise.catch(() => {}).then(() => loadApp());
  }
  loadAppSettingsKey = settingsKey;
  loadAppPromise = (async () => {
    const url = await targetUrl();
    if (!mainWindow || mainWindow.isDestroyed()) createMainWindow();
    await mainWindow.loadURL(url);
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
  })().finally(() => {
    loadAppPromise = null;
    loadAppSettingsKey = null;
  });
  return loadAppPromise;
}

// Settings IPC is only for the bundled local settings page. A hosted (or
// compromised local) server origin must never read or repoint settings.
function isTrustedSettingsSender(event) {
  try {
    const url = new URL(event.senderFrame?.url || '');
    if (url.protocol !== 'file:') return false;
    const { fileURLToPath } = require('node:url');
    return path.resolve(fileURLToPath(url)) === path.resolve(__dirname, 'settings.html');
  } catch {
    return false;
  }
}

ipcMain.handle('desktop:get-settings', (event) => {
  if (!isTrustedSettingsSender(event)) throw new Error('Settings are only available from the desktop settings page.');
  return readSettings();
});
ipcMain.handle('desktop:save-settings', async (event, input) => {
  if (!isTrustedSettingsSender(event)) throw new Error('Settings are only available from the desktop settings page.');
  const mode = input && input.mode === 'hosted' ? 'hosted' : 'local';
  const serverUrl = mode === 'hosted' ? cleanHostedUrl(input.serverUrl) : String(input?.serverUrl || '').trim();
  writeSettings({ mode, serverUrl });
  if (settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.close();
  await loadApp();
  return { ok: true };
});

// Wthme is a study companion, not a game: keep GPU use low so other apps
// keep their frame rate. Software compositing is plenty for this UI, while
// WebRTC still uses the platform codecs for voice and screen share.
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu-compositing');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    // Recreate the window too, not just focus an existing one: the
    // first instance may be sitting windowless in the tray.
    showMainWindow();
  });

  app.whenReady().then(async () => {
    session.defaultSession.setDisplayMediaRequestHandler(
      async (_request, callback) => {
        try {
          const sources = await desktopCapturer.getSources({
            types: ['screen', 'window'],
            thumbnailSize: { width: 0, height: 0 },
            fetchWindowIcons: false,
          });
          const screen = sources.find((source) => source.id.startsWith('screen:')) ?? sources[0];
          callback(screen ? { video: screen } : {});
        } catch {
          callback({});
        }
      },
      { useSystemPicker: true },
    );
    buildMenu();
    createTray();
    startAutoUpdater();
    // macOS dock click: restore the hidden/minimized window, or
    // recreate it if it was closed. Registered before the first load
    // so a dock click during startup joins that load instead of
    // being missed.
    app.on('activate', () => {
      showMainWindow();
    });
    try {
      await loadApp();
    } catch (error) {
      dialog.showErrorBox('Could not start Wthme', error instanceof Error ? error.message : String(error));
      openSettings();
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && !tray) app.quit();
  });
  app.on('before-quit', () => {
    isQuitting = true;
    stopLocalServer();
  });
}
