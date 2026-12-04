const { app, BrowserWindow, Menu, globalShortcut, ipcMain, session, shell } = require('electron');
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
let boundsPath;
let isQuitting = false;

function normalizeServer(value) {
  const url = new URL(value.trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Enter the server address with its scheme and optional port.');
  }
  return url.origin;
}

function loadBounds() {
  try {
    const raw = JSON.parse(fs.readFileSync(boundsPath, 'utf8'));
    if (typeof raw.width === 'number' && typeof raw.height === 'number' &&
        raw.width >= 480 && raw.height >= 480) {
      return {
        width: Math.round(raw.width),
        height: Math.round(raw.height),
        ...(typeof raw.x === 'number' && typeof raw.y === 'number'
          ? { x: Math.round(raw.x), y: Math.round(raw.y) }
          : {})
      };
    }
  } catch {
    // Use default window size on first launch.
  }
  return { width: 1280, height: 840 };
}

function saveBounds(win) {
  if (!boundsPath || !win || win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
  try {
    const bounds = win.getBounds();
    const tmp = boundsPath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(bounds), { mode: 0o600 });
    fs.renameSync(tmp, boundsPath);
  } catch {
    // Non-critical persistence error.
  }
}

function showWindow(webPreferences, allowNavigation, openBrowser) {
  const previous = currentWindow;
  const savedBounds = loadBounds();
  const isMac = process.platform === 'darwin';
  const win = new BrowserWindow({
    title: 'SongArr',
    ...savedBounds,
    minWidth: 480,
    minHeight: 480,
    show: false,
    backgroundColor: '#0c0f1d',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: { ...preferences, ...webPreferences }
  });
  currentWindow = win;

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) win.show();
  });

  let saveTimer;
  const scheduleBoundsSave = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveBounds(win), 400);
  };
  win.on('resize', scheduleBoundsSave);
  win.on('move', scheduleBoundsSave);

  // On macOS, hide window instead of killing playback when clicking the red close button.
  win.on('close', (event) => {
    saveBounds(win);
    if (isMac && !isQuitting && allowNavigation !== null) {
      event.preventDefault();
      win.hide();
    }
  });

  win.on('closed', () => {
    clearTimeout(saveTimer);
    if (currentWindow === win) currentWindow = undefined;
  });

  const restrictNavigation = (event) => {
    if (openBrowser?.(event.url)) {
      event.preventDefault();
      void shell.openExternal(event.url).catch(() => {});
    } else if (!allowNavigation || !allowNavigation(event.url)) {
      event.preventDefault();
    }
  };
  win.webContents.on('will-navigate', restrictNavigation);
  win.webContents.on('will-redirect', restrictNavigation);
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (openBrowser?.(url)) void shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  previous?.destroy();
  return win;
}

function showSetup(message = '') {
  setupMessage = message;
  const win = showWindow({
    preload: path.join(__dirname, 'setup-preload.cjs')
  }, null);
  void win.loadFile(setupPath);
}

function navigateTo(pathname) {
  if (!serverUrl || !currentWindow || currentWindow.isDestroyed()) return;
  const safePath = JSON.stringify(pathname);
  void currentWindow.webContents
    .executeJavaScript(`
      (() => {
        const link = document.querySelector('a[href=' + ${safePath} + ']');
        if (link) { link.click(); return true; }
        return false;
      })()
    `)
    .then((handled) => {
      if (!handled && currentWindow && !currentWindow.isDestroyed()) {
        void currentWindow.loadURL(serverUrl + pathname);
      }
    })
    .catch(() => {
      if (currentWindow && !currentWindow.isDestroyed()) {
        void currentWindow.loadURL(serverUrl + pathname);
      }
    });
}

function showSongArr() {
  if (!serverUrl) {
    showSetup();
    return;
  }
  const origin = serverUrl;
  const win = showWindow(
    { partition: 'persist:songarr' },
    (url) => {
      try {
        return new URL(url).origin === origin;
      } catch {
        return false;
      }
    },
    (url) => {
      try {
        const parsed = new URL(url);
        return parsed.origin !== origin && ['http:', 'https:'].includes(parsed.protocol);
      } catch {
        return false;
      }
    }
  );
  // Open the full SongArr music app (Home, Discover, Genres, Library, Local Player, Playlists, Requests, Settings)
  void win.loadURL(origin + '/').catch(() => {
    if (currentWindow === win) {
      showSetup('Could not open SongArr. Check the address and your connection to the server.');
    }
  });
}

function triggerWebAction(js) {
  if (!currentWindow || currentWindow.isDestroyed()) return;
  void currentWindow.webContents.executeJavaScript(js).catch(() => {});
}

function registerMediaKeys() {
  try {
    globalShortcut.register('MediaPlayPause', () => {
      triggerWebAction(`
        (() => {
          const btn = document.querySelector('button[aria-label="Play"], button[aria-label="Pause"]');
          if (btn) { btn.click(); return; }
          const audio = document.querySelector('audio');
          if (audio) { audio.paused ? audio.play() : audio.pause(); }
        })()
      `);
    });
    globalShortcut.register('MediaNextTrack', () => {
      triggerWebAction(`document.querySelector('button[aria-label="Next track"]')?.click()`);
    });
    globalShortcut.register('MediaPreviousTrack', () => {
      triggerWebAction(`document.querySelector('button[aria-label="Previous track"]')?.click()`);
    });
  } catch {
    // Global media shortcuts may be unavailable on some Linux/Wayland sessions.
  }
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
    else {
      if (currentWindow.isMinimized()) currentWindow.restore();
      currentWindow.show();
      currentWindow.focus();
    }
  });
  app.on('before-quit', () => {
    isQuitting = true;
  });
  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('activate', () => {
    if (!currentWindow) showSongArr();
    else {
      currentWindow.show();
      currentWindow.focus();
    }
  });

  app.whenReady().then(() => {
    settingsPath = path.join(app.getPath('userData'), 'server.json');
    boundsPath = path.join(app.getPath('userData'), 'window-bounds.json');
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
          { label: 'Settings', accelerator: 'CmdOrCtrl+,', click: () => navigateTo('/settings') },
          { label: 'Change Server…', click: () => showSetup() },
          {
            label: 'Clear Cache & Reload',
            accelerator: 'CmdOrCtrl+Shift+R',
            click: () => {
              if (!currentWindow || currentWindow.isDestroyed()) return;
              void currentWindow.webContents.session.clearCache().finally(() => {
                if (currentWindow && !currentWindow.isDestroyed()) {
                  currentWindow.webContents.reloadIgnoringCache();
                }
              });
            }
          },
          { type: 'separator' },
          { role: 'hide' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { role: 'quit' }
        ]
      },
      {
        label: 'Navigate',
        submenu: [
          { label: 'Home', accelerator: 'CmdOrCtrl+1', click: () => navigateTo('/') },
          { label: 'Local Player', accelerator: 'CmdOrCtrl+2', click: () => navigateTo('/library/local') },
          { label: 'Discover', accelerator: 'CmdOrCtrl+3', click: () => navigateTo('/discover') },
          { label: 'Browse Genres', accelerator: 'CmdOrCtrl+4', click: () => navigateTo('/genre') },
          { label: 'Library', accelerator: 'CmdOrCtrl+5', click: () => navigateTo('/library') },
          { label: 'Playlists', accelerator: 'CmdOrCtrl+6', click: () => navigateTo('/playlists') },
          { label: 'Requests', accelerator: 'CmdOrCtrl+7', click: () => navigateTo('/requests') }
        ]
      },
      {
        label: 'Playback',
        submenu: [
          {
            label: 'Play / Pause',
            accelerator: 'CmdOrCtrl+P',
            click: () => triggerWebAction(`document.querySelector('button[aria-label="Play"], button[aria-label="Pause"]')?.click()`)
          },
          {
            label: 'Next Track',
            accelerator: 'CmdOrCtrl+Right',
            click: () => triggerWebAction(`document.querySelector('button[aria-label="Next track"]')?.click()`)
          },
          {
            label: 'Previous Track',
            accelerator: 'CmdOrCtrl+Left',
            click: () => triggerWebAction(`document.querySelector('button[aria-label="Previous track"]')?.click()`)
          }
        ]
      },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { role: 'windowMenu' }
    ]));

    registerMediaKeys();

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
