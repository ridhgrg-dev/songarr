const { app, BrowserWindow, Menu, ipcMain, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const setupPath = path.join(__dirname, 'setup.html');
const setupUrl = pathToFileURL(setupPath).href;
const preferences = { sandbox: true, contextIsolation: true, nodeIntegration: false };
let currentWindow;
let serverUrl = '';
let setupMessage = '';
let settingsPath;

function normalizeServer(value) {
  const url = new URL(value.trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Enter the server address with its scheme and optional port.');
  }
  return url.origin;
}

function showWindow(webPreferences, allowNavigation, openBrowser) {
  const previous = currentWindow;
  const window = new BrowserWindow({
    title: 'SongArr',
    width: 1200,
    height: 800,
    minWidth: 400,
    minHeight: 440,
    backgroundColor: '#11131e',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: { ...preferences, ...webPreferences }
  });
  currentWindow = window;
  window.on('closed', () => {
    if (currentWindow === window) currentWindow = undefined;
  });
  const restrictNavigation = (event) => {
    if (openBrowser?.(event.url)) {
      event.preventDefault();
      void shell.openExternal(event.url).catch(() => {});
    } else if (!allowNavigation(event.url)) {
      event.preventDefault();
    }
  };
  window.webContents.on('will-navigate', restrictNavigation);
  window.webContents.on('will-redirect', restrictNavigation);
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (openBrowser?.(url)) void shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  previous?.destroy();
  return window;
}

function showSetup(message = '') {
  setupMessage = message;
  const window = showWindow({
    preload: path.join(__dirname, 'setup-preload.cjs')
  }, () => false);
  void window.loadFile(setupPath);
}

function showSongArr() {
  if (!serverUrl) {
    showSetup();
    return;
  }
  const origin = serverUrl;
  const window = showWindow(
    { partition: 'persist:songarr' },
    (url) => new URL(url).origin === origin,
    (url) => {
      const link = new URL(url);
      return link.origin === origin && ['/auth/link', '/setup'].includes(link.pathname);
    }
  );
  void window.webContents.session.clearCache().catch(() => {}).finally(() => {
    void window.loadURL(origin + '/listen?client=embedded').catch(() => {
      if (currentWindow === window) {
        showSetup('Could not open SongArr. Check the address and your connection to the server.');
      }
    });
  });
}

function isSetupFrame(event) {
  const frame = event.senderFrame;
  return frame && event.sender === currentWindow?.webContents &&
    frame === event.sender.mainFrame && frame.url === setupUrl;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!currentWindow) showSongArr();
    if (currentWindow.isMinimized()) currentWindow.restore();
    currentWindow.focus();
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('activate', () => {
    if (!currentWindow) showSongArr();
  });

  app.whenReady().then(() => {
    settingsPath = path.join(app.getPath('userData'), 'server.json');
    try {
      serverUrl = normalizeServer(JSON.parse(fs.readFileSync(settingsPath, 'utf8')).url);
    } catch {
      // Start with the connection form if no valid address was saved.
    }

    const serverSession = session.fromPartition('persist:songarr');
    serverSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    serverSession.setPermissionCheckHandler(() => false);

    Menu.setApplicationMenu(Menu.buildFromTemplate([
      {
        label: 'SongArr',
        submenu: [
          { label: 'Change Server…', accelerator: 'CmdOrCtrl+,', click: () => showSetup() },
          { type: 'separator' },
          { role: 'quit' }
        ]
      },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { role: 'windowMenu' }
    ]));

    ipcMain.handle('setup:read', (event) => {
      if (!isSetupFrame(event)) throw new Error('Invalid setup window.');
      return { url: serverUrl, message: setupMessage };
    });
    ipcMain.handle('setup:connect', (event, value) => {
      if (!isSetupFrame(event)) throw new Error('Invalid setup window.');
      let url;
      try {
        url = normalizeServer(value);
      } catch {
        throw new Error('Enter an address such as https://songarr.example.com or http://elite-omv:8688.');
      }
      try {
        const temporaryPath = settingsPath + '.tmp';
        fs.writeFileSync(temporaryPath, JSON.stringify({ url }), { mode: 0o600 });
        fs.renameSync(temporaryPath, settingsPath);
      } catch {
        throw new Error('SongArr could not save the server address.');
      }
      serverUrl = url;
      showSongArr();
    });
    showSongArr();
  });
}
